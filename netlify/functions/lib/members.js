// Member shaping helpers. One row in -> one clean API object out.
import { db } from "./db.js";

export const MEMBER_COLUMNS = `
  m.*,
  p.firstname AS parent_firstname,
  p.lastname AS parent_lastname,
  p.is_delinquent AS parent_is_delinquent,
  (SELECT COUNT(*) FROM members c WHERE c.parent_member_id = m.id) AS created_dependents_count
`;

export const MEMBER_FROM = `
  FROM members m
  LEFT JOIN members p ON p.id = m.parent_member_id
`;

export function calculateAge(birthdateStr) {
  if (!birthdateStr) return null;
  const dob = new Date(birthdateStr);
  if (Number.isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
  return age >= 0 ? age : 0;
}

export function formatMemberRow(row) {
  const id = Number(row.id);
  const parentId = row.parent_member_id ? Number(row.parent_member_id) : null;
  const parentName =
    parentId && row.parent_firstname
      ? `${row.parent_firstname} ${row.parent_lastname}`
      : "";
  const isChild = row.user_type === "child" || Boolean(parentId);
  const totalHousehold = Math.max(1, Number(row.total_household) || 1);
  const createdDependents = Number(row.created_dependents_count) || 0;
  const maxAdditionalDependents = isChild ? 0 : Math.max(0, totalHousehold - 1);

  const ownDelinquent = Number(row.is_delinquent) === 1;
  const parentDelinquent = Boolean(parentId) && Number(row.parent_is_delinquent) === 1;
  const isDelinquent = Boolean(ownDelinquent || parentDelinquent);

  return {
    id,
    username: String(row.username),
    lastname: String(row.lastname),
    firstname: String(row.firstname),
    middlename: String(row.middlename || ""),
    birthdate: String(row.birthdate),
    age: calculateAge(String(row.birthdate)),
    gender: String(row.gender),
    nationality: String(row.nationality),
    block_no: String(row.block_no),
    lot_no: String(row.lot_no),
    total_household: totalHousehold,
    user_type: String(row.user_type),
    is_child: isChild,
    parent_member_id: parentId,
    parent_name: parentName,
    child_badge: isChild && parentName
      ? `Child of ${parentName}`
      : isChild
        ? "Household Child"
        : "",
    is_delinquent: isDelinquent,
    delinquent_reason: !isDelinquent
      ? ""
      : isChild && parentDelinquent && parentName
        ? `Delinquent (Household under ${parentName})`
        : "Delinquent",
    can_view_dues: !isChild,
    can_manage_household: !isChild,
    can_use_amenities: !isDelinquent,
    created_dependents_count: createdDependents,
    remaining_dependent_slots: Math.max(0, maxAdditionalDependents - createdDependents),
    bio: String(row.bio || ""),
    avatar_color: String(row.avatar_color || "#7e22ce"),
    avatar_url: String(row.avatar_url || ""),
  };
}

export function buildMemberList(rows) {
  return rows.map(formatMemberRow);
}

export async function getMemberById(id) {
  const result = await db.execute({
    sql: `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM} WHERE m.id = ? LIMIT 1`,
    args: [Number(id)],
  });
  return result.rows[0] ? formatMemberRow(result.rows[0]) : null;
}

export async function getMemberByUsername(username) {
  const result = await db.execute({
    sql: `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM} WHERE m.username = ? LIMIT 1`,
    args: [String(username)],
  });
  return result.rows[0] ? formatMemberRow(result.rows[0]) : null;
}

export async function listMembers() {
  const result = await db.execute(
    `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM}
     ORDER BY m.block_no ASC, m.lot_no ASC, m.lastname ASC`
  );
  return buildMemberList(result.rows);
}
