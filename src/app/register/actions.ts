"use server";

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { generateSixDigitCode, hashToken } from "@/lib/auth/tokens";
import { sendMail } from "@/lib/mail/sendMail";
import { consumeRateLimit, currentIp, HOUR } from "@/lib/auth/rateLimit";

const ALLOWED_EMAIL_DOMAIN = "@nms.eu";
const CODE_TTL_MINUTES = 15;
const MAX_ATTEMPTS = 5;

// Limity proti zahlcení (každý pokus může poslat e-mail s kódem).
const REGISTER_MAX_PER_IP_PER_HOUR = 10;
const REGISTER_MAX_PER_EMAIL_PER_HOUR = 3;
const RESEND_MAX_PER_EMAIL_PER_HOUR = 3;

const RATE_LIMITED_ERROR = "Příliš mnoho pokusů o registraci. Zkus to prosím znovu za hodinu.";

async function sendVerificationCode(email: string, name: string, code: string) {
  await sendMail({
    to: email,
    subject: "Kontroly MS — ověřovací kód pro registraci",
    html: `<p>Ahoj${name ? " " + name : ""},</p>
<p>pro dokončení registrace do appky Kontroly MS opiš do formuláře tenhle ověřovací kód. Platí ${CODE_TTL_MINUTES} minut.</p>
<p style="font-size:28px;font-weight:700;letter-spacing:4px;">${code}</p>
<p>Pokud jsi o registraci nežádal/a, tenhle e-mail jen ignoruj.</p>`,
    text: `Ahoj${name ? " " + name : ""},\n\nOvěřovací kód pro dokončení registrace do appky Kontroly MS (platí ${CODE_TTL_MINUTES} minut):\n${code}\n\nPokud jsi o registraci nežádal/a, e-mail ignoruj.`,
  });
}

export async function registerUser(formData: FormData) {
  const email = String(formData.get("email") || "")
    .toLowerCase()
    .trim();
  const firstName = String(formData.get("firstName") || "").trim();
  const lastName = String(formData.get("lastName") || "").trim();
  const password = String(formData.get("password") || "");

  if (!/^[^\s@]+@nms\.eu$/.test(email)) {
    redirect(
      `/register?error=${encodeURIComponent(
        `Registrace je možná pouze s NMS e-mailovou adresou (${ALLOWED_EMAIL_DOMAIN}).`
      )}`
    );
  }

  if (!firstName || !lastName || !password || password.length < 8) {
    redirect(`/register?error=${encodeURIComponent("Vyplň jméno, příjmení a heslo (min. 8 znaků).")}`);
  }

  if (
    !(await consumeRateLimit(`register:ip:${currentIp()}`, REGISTER_MAX_PER_IP_PER_HOUR, HOUR)) ||
    !(await consumeRateLimit(`register:email:${email}`, REGISTER_MAX_PER_EMAIL_PER_HOUR, HOUR))
  ) {
    redirect(`/register?error=${encodeURIComponent(RATE_LIMITED_ERROR)}`);
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    redirect(`/register?error=${encodeURIComponent("Uživatel s tímto e-mailem už existuje.")}`);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const name = `${firstName} ${lastName}`.trim();

  // Předem povolený e-mail (nastavuje admin na /users) — identitu v tomhle
  // případě ověřil admin, co adresu přidal, takže se účet založí rovnou
  // bez ověřovacího kódu. Povolení je jednorázové.
  const allowed = await prisma.allowedRegistrationEmail.findUnique({ where: { email } });
  if (allowed) {
    try {
      await prisma.$transaction([
        prisma.user.create({ data: { email, name, passwordHash } }),
        prisma.allowedRegistrationEmail.delete({ where: { id: allowed.id } }),
      ]);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        redirect(`/register?error=${encodeURIComponent("Uživatel s tímto e-mailem už existuje.")}`);
      }
      throw error;
    }
    redirect("/login?registered=1");
  }

  // Rozpracovanou (ještě platnou) registraci nejde přepsat — jinak by kdokoli
  // mohl kolegovi uprostřed registrace podstrčit vlastní heslo a ten by pak
  // kódem z e-mailu založil účet s cizím heslem. Po vypršení (15 min) jde znovu.
  const pendingNow = await prisma.pendingRegistration.findUnique({ where: { email } });
  if (pendingNow && pendingNow.expiresAt > new Date()) {
    redirect(
      `/register/verify?email=${encodeURIComponent(email)}&error=${encodeURIComponent(
        `Na tenhle e-mail už registrace čeká na ověření. Zadej kód z e-mailu, nebo si nech poslat nový. Znovu se registrovat jde až po ${CODE_TTL_MINUTES} minutách.`
      )}`
    );
  }

  const code = generateSixDigitCode();

  // upsert podle e-mailu — nová registrace stejné adresy nahradí předchozí VYPRŠELOU nedokončenou.
  await prisma.pendingRegistration.upsert({
    where: { email },
    create: {
      email,
      name,
      passwordHash,
      codeHash: hashToken(code),
      attempts: 0,
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000),
    },
    update: {
      name,
      passwordHash,
      codeHash: hashToken(code),
      attempts: 0,
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000),
    },
  });

  try {
    await sendVerificationCode(email, name, code);
  } catch (error) {
    console.error("Nepodařilo se odeslat ověřovací kód při registraci:", error);
    redirect(
      `/register?error=${encodeURIComponent(
        "Nepodařilo se odeslat ověřovací e-mail. Zkus registraci prosím znovu."
      )}`
    );
  }

  redirect(`/register/verify?email=${encodeURIComponent(email)}`);
}

export async function verifyRegistrationCode(formData: FormData) {
  const email = String(formData.get("email") || "")
    .toLowerCase()
    .trim();
  const code = String(formData.get("code") || "").trim();

  const notFoundError = (): never =>
    redirect(
      `/register?error=${encodeURIComponent(
        "Registrace vypršela nebo neexistuje. Zaregistruj se prosím znovu."
      )}`
    );

  if (!email) notFoundError();

  const pending = await prisma.pendingRegistration.findUnique({ where: { email } });
  if (!pending) notFoundError();
  if (!pending) return; // typová hlídka — notFoundError() vždy redirectuje (never)

  if (pending.expiresAt < new Date()) {
    await prisma.pendingRegistration.delete({ where: { id: pending.id } });
    redirect(`/register?error=${encodeURIComponent("Kód vypršel. Zaregistruj se prosím znovu.")}`);
  }

  if (pending.attempts >= MAX_ATTEMPTS) {
    await prisma.pendingRegistration.delete({ where: { id: pending.id } });
    redirect(`/register?error=${encodeURIComponent("Příliš mnoho pokusů. Zaregistruj se prosím znovu.")}`);
  }

  // Pokus se započítá atomicky PŘED porovnáním kódu — paralelní požadavky tak
  // nemůžou obejít limit MAX_ATTEMPTS (dřív se četlo a zapisovalo zvlášť).
  const consumed = await prisma.pendingRegistration.updateMany({
    where: { id: pending.id, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (consumed.count === 0) {
    await prisma.pendingRegistration.deleteMany({ where: { id: pending.id } });
    redirect(`/register?error=${encodeURIComponent("Příliš mnoho pokusů. Zaregistruj se prosím znovu.")}`);
  }

  if (!code || hashToken(code) !== pending.codeHash) {
    const remaining = MAX_ATTEMPTS - (pending.attempts + 1);
    redirect(
      `/register/verify?email=${encodeURIComponent(email)}&error=${encodeURIComponent(
        remaining > 0
          ? `Nesprávný kód. ${remaining === 1 ? "Zbývá 1 pokus" : `Zbývají ${remaining} pokusy`}.`
          : "Nesprávný kód."
      )}`
    );
  }

  try {
    await prisma.user.create({
      data: { email: pending.email, name: pending.name, passwordHash: pending.passwordHash },
    });
  } catch (error) {
    // Race condition (paralelní registrace / dvojklik) — účet už existuje, prostě to necháme dojít na login.
    // Jiná chyba (výpadek DB apod.) se nesmí tvářit jako "Účet založen".
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
  }

  await prisma.pendingRegistration.deleteMany({ where: { id: pending.id } });

  redirect("/login?registered=1");
}

export async function resendRegistrationCode(formData: FormData) {
  const email = String(formData.get("email") || "")
    .toLowerCase()
    .trim();

  if (!(await consumeRateLimit(`register:resend:${email}`, RESEND_MAX_PER_EMAIL_PER_HOUR, HOUR))) {
    redirect(
      `/register/verify?email=${encodeURIComponent(email)}&error=${encodeURIComponent(
        "Kód už byl odeslán několikrát. Zkus to prosím znovu za hodinu."
      )}`
    );
  }

  const pending = await prisma.pendingRegistration.findUnique({ where: { email } });
  if (!pending) {
    redirect(
      `/register?error=${encodeURIComponent(
        "Registrace vypršela nebo neexistuje. Zaregistruj se prosím znovu."
      )}`
    );
  }

  const code = generateSixDigitCode();
  await prisma.pendingRegistration.update({
    where: { id: pending.id },
    data: {
      codeHash: hashToken(code),
      attempts: 0,
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000),
    },
  });

  try {
    await sendVerificationCode(pending.email, pending.name, code);
  } catch (error) {
    console.error("Nepodařilo se znovu odeslat ověřovací kód:", error);
    redirect(
      `/register/verify?email=${encodeURIComponent(email)}&error=${encodeURIComponent(
        "Nepodařilo se odeslat nový kód, zkus to prosím za chvíli znovu."
      )}`
    );
  }

  redirect(`/register/verify?email=${encodeURIComponent(email)}&sent=1`);
}
