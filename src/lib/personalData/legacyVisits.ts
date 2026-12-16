import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Návštěvy, ve kterých ještě zbyly osobní údaje ze starších importů: buď
 * nebyly vůbec anonymizované (anonymizedAt = null), nebo v datech mají
 * sloupce s identitou shoppera/kontrolorky (dřív se jen pseudonymizovaly,
 * teď se zahazují celé). Podmínka odpovídá isIdentityColumn
 * v src/lib/anonymize/anonymize.ts.
 */
const NEEDS_CLEANUP = Prisma.sql`(
  v."anonymizedAt" IS NULL
  OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(v."data") AS k(key)
    WHERE trim(regexp_replace(lower(k.key), '[[:space:]]*:[[:space:]]*', ':', 'g'))
            IN ('email', 'e-mail', 'mail', 'phone', 'phonenumber', 'phone number', 'telefon', 'mobil', 'mobile')
       OR regexp_replace(lower(k.key), '[[:space:]_-]+', '', 'g')
            ~ '^(ms|shopper|control|kontrol[^:]*):.*(name|jmen|jmén|prijmen|příjmen|přijmen|mail|phone|tel|mobil|adres)'
  )
)`;

export async function countVisitsWithPersonalData(): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "visits" v WHERE ${NEEDS_CLEANUP}`;
  return rows[0]?.n ?? 0;
}

interface LegacyVisit {
  id: string;
  waveId: string;
  data: Prisma.JsonValue;
  anonymizedAt: Date | null;
}

export async function findVisitsWithPersonalData(
  limit: number,
  excludeIds: string[]
): Promise<LegacyVisit[]> {
  const exclude = excludeIds.length > 0 ? Prisma.sql`AND v."id" NOT IN (${Prisma.join(excludeIds)})` : Prisma.empty;
  return prisma.$queryRaw<LegacyVisit[]>`
    SELECT v."id", v."waveId", v."data", v."anonymizedAt" FROM "visits" v
    WHERE ${NEEDS_CLEANUP} ${exclude}
    LIMIT ${limit}`;
}
