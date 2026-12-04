/**
 * EMP.1e — display label for the person behind a refund.
 *
 * Shows the employee name when the Cloud recorded one; owner-grant actors
 * (`portal:…`) read as "Owner authorization". The raw audit actor stays
 * unchanged in the data and in the CSV `actor` column.
 */
export function refundActorLabel(
  input: { employeeName?: string | null; actor?: string | null },
  ownerAuthorizationLabel: string,
): string | null {
  const name = input.employeeName?.trim();
  if (name) return name;
  const actor = input.actor?.trim();
  if (!actor) return null;
  if (actor.startsWith("portal:")) return ownerAuthorizationLabel;
  return actor;
}
