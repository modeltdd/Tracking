/**
 * ===== Committee Set Management (2026-11-17, รอบ 2) =====
 * แทนที่ ChairMaster/SecretaryMaster/CommitteeMemberMap/CommitteeSecretaryMap/CommitteeRoster ทั้งหมดด้วย 3
 * ตารางสัมพันธ์จริงที่ Admin เพิ่ม/แก้/ลบได้จากหน้า Admin (ไม่ใช่แค่ import อ่านอย่างเดียวแบบ CommitteeRoster เดิม)
 * ตามสเปคที่ผู้ใช้กำหนดเป๊ะ — ห้าม field กรรมการ1/กรรมการ2.../ผู้ช่วยเลขานุการ1/2... ใช้ relational structure แทน:
 *   CommitteeMember (master บุคลากรรวมทุกบทบาท, dedupe จริง) -> CommitteeAssignment (join set×member×role_code)
 *   <- CommitteeSet (position+specialty+team เป็น entity ของตัวเอง, แทน committee_code text คำนวณสดเดิม)
 * role_code เป็น business key ปิด 4 ค่า (ไม่ใช่ข้อความไทย) ชีตเดิมทั้ง 5 ไม่ลบ หยุดเขียนเฉยๆ
 *
 * ลำดับงาน: analyzeCommitteeSetMigration() (อ่านอย่างเดียว ตรวจ cardinality จริงกับ CommitteeRoster เดิม,
 * ไม่เขียนอะไร) -> migrateCommitteeSetsFromRoster() (รันเองเท่านั้น, สำรอง CommitteeMember/CommitteeSet/
 * CommitteeAssignment เดิมถ้ามีก่อนเขียนทับ, ล้าง+เขียนใหม่ทั้งหมด = idempotent) -> ใช้หน้า Admin ไล่แก้คณะที่ยัง
 * เกินจำนวนสูงสุดต่อบทบาท (ยกเลิกจำนวนขั้นต่ำแล้ว 2026-12-17 — ตรวจเฉพาะตอน Admin กด Save ชุดนั้นใหม่ — ของเดิมที่ยังไม่ถูกแก้ยังอ่านได้
 * ตามปกติ ตามที่ผู้ใช้ยืนยันแล้ว "ให้ Admin แก้เองทีละคนทีหลัง") + บทบาท "ไม่ระบุ" จาก CommitteeRoster เดิม (11
 * รายการ) ไม่ migrate เป็น role_code ไหนเลย (ไม่มีที่ไปใน 4 ค่าปิด) — เก็บรายชื่อไว้ให้ Admin มากำหนด role เองทีหลัง
 * ผ่าน listUnassignedRoleCandidates_() แยกหาก
 */

var ROLE_CODES_ = ['CHAIRMAN', 'MEMBER', 'SECRETARY', 'ASSISTANT_SECRETARY'];
var ROLE_CODE_DISPLAY_TH_ = {
  CHAIRMAN: 'ประธานกรรมการ', MEMBER: 'กรรมการ', SECRETARY: 'เลขานุการ', ASSISTANT_SECRETARY: 'ผู้ช่วยเลขานุการ',
};
/** จำนวนสูงสุดต่อ role_code ต่อ 1 ชุด (0 = ไม่จำกัด) — 2026-12-17 ยกเลิกจำนวนขั้นต่ำทุกบทบาทตามที่ผู้ใช้สั่ง เหลือเฉพาะ
 *  เพดานเดิม การบันทึกได้ไม่ได้แปลว่าองค์ประกอบคณะครบตามหลักเกณฑ์ราชการ */
var ROLE_CODE_MAX_ = { CHAIRMAN: 1, MEMBER: 0, SECRETARY: 1, ASSISTANT_SECRETARY: 0 };

/** แยกคำนำหน้า/ชื่อ/นามสกุล จาก display_name เดิม (CommitteeRoster) — ยืนยันจากข้อมูลจริงแล้วว่ามีแค่ 3 คำนำหน้า
 *  (นาย/นาง/นางสาว) ครบทุกแถวที่ entity_type='person' (135/135 แถว, Excel COM dump 2026-11-17) entity_type=
 *  'office' ไม่มีคำนำหน้า/ชื่อจริง (ตามสเปคข้อ 6 ห้ามสร้างชื่อบุคคลแทน) เก็บข้อความเต็มไว้ที่ last_name อย่างเดียว */
function splitThaiPersonName_(displayName, entityType) {
  var name = String(displayName || '').trim();
  if (entityType === 'office') return { prefix: '', firstName: '', lastName: name };
  var m = name.match(/^(นางสาว|นาย|นาง)(.+)$/);
  if (!m) return { prefix: '', firstName: name, lastName: '' };
  var rest = m[2].trim().split(/\s+/);
  return { prefix: m[1], firstName: rest[0] || '', lastName: rest.slice(1).join(' ') };
}

/**
 * ชื่อเต็มสำหรับแสดงผล/ค้นหา จาก CommitteeMember 1 แถว — ย้อนกลับของ splitThaiPersonName_ (2026-11-19 แก้บั๊กจริง
 * ที่ผู้ใช้รายงาน: "วราภรณ์พัฒน์เพียร" ติดกันไม่มีช่องว่าง — ของเดิมใช้ .join(m.prefix ? '' : ' ') ซึ่ง join()
 * ใช้ตัวคั่นเดียวกันทุกช่องในอาร์เรย์ พอ prefix มีค่า เลยทำให้ first_name กับ last_name ติดกันไปด้วย ไม่ใช่แค่
 * prefix กับ first_name ที่ตั้งใจให้ติดกัน (คำนำหน้าไทยเขียนชิดชื่อ) ต้องคั่นแยกเฉพาะจุด: prefix+first_name ไม่มี
 * เว้นวรรค (ธรรมเนียมภาษาไทย) ส่วน first_name+last_name ต้องมีเว้นวรรค 1 ช่องเสมอ) trim ทุกส่วนกันช่องว่างซ้ำ/
 * ต้น-ท้าย ไม่มี null/undefined (entity_type='office' ไม่มีคำนำหน้า/ชื่อจริง เก็บข้อความเต็มไว้ที่ last_name เดียว
 * อยู่แล้ว — คงพฤติกรรมเดิม)
 */
function committeeMemberFullName_(m) {
  if (m.entity_type === 'office') return String(m.last_name || '').trim();
  var prefix = String(m.prefix || '').trim();
  var first = String(m.first_name || '').trim();
  var last = String(m.last_name || '').trim();
  return (prefix + first + (last ? ' ' + last : '')).trim();
}

/** ค้นหา CommitteeMember (active) ด้วยคำค้น — จับคู่ชื่อ/ตำแหน่งงาน/หน่วยงาน/จังหวัด (contains, ไม่สนตัวพิมพ์)
 *  ตามสเปคข้อ 13 — คืน array รายการที่ตรง พร้อม fullName/label สำหรับ dropdown */
function searchCommitteeMembers_(ss, query) {
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  if (!sheet) return [];
  var q = String(query || '').trim().toLowerCase();
  return readSheetAsObjects_(sheet).filter(function (m) { return m.active; }).map(function (m) {
    var fullName = committeeMemberFullName_(m);
    return { member_id: m.member_id, fullName: fullName, jobTitle: m.job_title, organization: m.organization, province: m.province };
  }).filter(function (m) {
    if (!q) return true;
    var haystack = [m.fullName, m.jobTitle, m.organization, m.province].join(' ').toLowerCase();
    return haystack.indexOf(q) !== -1;
  });
}

function findCommitteeMemberById_(ss, memberId) {
  if (!memberId) return null;
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  if (!sheet) return null;
  return readSheetAsObjects_(sheet).filter(function (m) { return m.member_id === memberId; })[0] || null;
}

/** สร้าง/แก้ไข CommitteeMember 1 คน (หน้า "จัดการบุคลากรคณะกรรมการ" สเปคข้อ 7) คืน { ok:true, member_id } หรือ
 *  { ok:false, errors:[...] } — validate เบื้องต้น: ต้องมีชื่อ (last_name อย่างน้อย) ตาม entity_type */
function performCommitteeMemberSave_(ss, user, e) {
  var memberId = String(e.parameter.member_id || '').trim();
  var entityType = e.parameter.entity_type === 'office' ? 'office' : 'person';
  var values = {
    prefix: String(e.parameter.prefix || '').trim(),
    first_name: String(e.parameter.first_name || '').trim(),
    last_name: String(e.parameter.last_name || '').trim(),
    job_title: String(e.parameter.job_title || '').trim(),
    organization: String(e.parameter.organization || '').trim(),
    province: String(e.parameter.province || '').trim(),
    phone: String(e.parameter.phone || '').trim(),
    entity_type: entityType,
  };
  var errors = [];
  if (entityType === 'office' && !values.last_name) errors.push('กรุณาระบุข้อความตำแหน่งที่ได้รับแต่งตั้ง');
  if (entityType === 'person' && !values.first_name && !values.last_name) errors.push('กรุณาระบุชื่อ-นามสกุล');
  if (errors.length) return { ok: false, errors: errors, values: values, isNew: !memberId, member_id: memberId };

  var sheet = ensureSheet_(ss, SHEET.COMMITTEE_MEMBER, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER]);
  var nowTs = now_();
  if (memberId) {
    var found = updateRowByHeaderWhere_(sheet, function (row) { return row.member_id === memberId; },
      Object.assign({}, values, { updated_at: nowTs }));
    if (!found) return { ok: false, errors: ['ไม่พบ member_id ที่จะแก้ไข'], values: values, isNew: false, member_id: memberId };
    return { ok: true, member_id: memberId };
  }
  var allRows = readSheetAsObjects_(sheet);
  var nextNum = allRows.length
    ? Math.max.apply(null, allRows.map(function (r) { return Number(String(r.member_id).replace('CM', '')) || 0; })) + 1 : 1;
  var newId = 'CM' + String(nextNum).padStart(4, '0');
  appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER],
    Object.assign({ member_id: newId, active: true, created_at: nowTs, updated_at: nowTs }, values));
  return { ok: true, member_id: newId };
}

/** deactivate เท่านั้น (ห้าม hard delete ตามสเปคข้อ 7/25) — คืน true ถ้าพบและปิดใช้งานสำเร็จ */
function deactivateCommitteeMember_(ss, memberId) {
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  if (!sheet) return false;
  return updateRowByHeaderWhere_(sheet, function (row) { return row.member_id === memberId; }, { active: false, updated_at: now_() });
}

/* ---------- CommitteeSet (ชุดคณะกรรมการ) ---------- */

function findCommitteeSetById_(ss, setId) {
  if (!setId) return null;
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_SET);
  if (!sheet) return null;
  return readSheetAsObjects_(sheet).filter(function (s) { return s.committee_set_id === setId; })[0] || null;
}

function listCommitteeSetsSorted_(ss) {
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_SET);
  if (!sheet) return [];
  return readSheetAsObjects_(sheet).sort(function (a, b) {
    return String(a.position_id).localeCompare(String(b.position_id)) || String(a.team_code).localeCompare(String(b.team_code), 'en', { numeric: true });
  });
}

/** รายการแต่งตั้ง (active) ของ 1 ชุด จัดกลุ่มตาม role_code เรียงตาม sort_order (สเปคข้อ 14) คืน
 *  { [role_code]: [{assignment_id, member_id, member, sort_order}, ...] } */
function findAssignmentsBySetGroupedByRole_(ss, setId) {
  var mapSheet = ss.getSheetByName(SHEET.COMMITTEE_ASSIGNMENT);
  if (!mapSheet) return {};
  var memberSheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  var membersById = {};
  if (memberSheet) readSheetAsObjects_(memberSheet).forEach(function (m) { membersById[m.member_id] = m; });

  var grouped = {};
  readSheetAsObjects_(mapSheet).filter(function (a) { return a.active && a.committee_set_id === setId; })
    .sort(function (a, b) { return Number(a.sort_order || 0) - Number(b.sort_order || 0); })
    .forEach(function (a) {
      (grouped[a.role_code] = grouped[a.role_code] || []).push({
        assignment_id: a.assignment_id, member_id: a.member_id, member: membersById[a.member_id] || null, sort_order: a.sort_order,
      });
    });
  return grouped;
}

/** ตรวจจำนวนสูงสุดต่อบทบาท — คืน array ข้อความ error (ว่าง [] = ผ่าน) assignedByRole = { role_code: [member_id, ...] } */
function validateCommitteeSetCardinality_(assignedByRole) {
  return ROLE_CODES_.filter(function (role) {
    return ROLE_CODE_MAX_[role] && (assignedByRole[role] || []).length > ROLE_CODE_MAX_[role];
  }).map(function (role) {
    return ROLE_CODE_DISPLAY_TH_[role] + 'ระบุได้ไม่เกิน ' + ROLE_CODE_MAX_[role] + ' คน';
  });
}

/**
 * ตรวจตำแหน่ง/ด้านสาขา/รหัสทีมซ้ำ/บุคคล กับ Master Data จริง — ค่าที่ไม่ได้เปลี่ยนจากของเดิมในชีตผ่านเสมอ (ข้อมูลเก่า
 * ที่อ้าง Master ซึ่งปิดใช้งานแล้วต้องยังแก้รายชื่อได้) ทีมซ้ำ = ตำแหน่ง+รหัสทีมเดียวกัน (committee_code เดียวกัน)
 */
function validateCommitteeSetReferences_(ss, setId, existing, values, allIds) {
  if (setId && !existing) return ['ไม่พบชุดคณะกรรมการที่จะแก้ไข (' + setId + ')'];
  var errors = [];
  var samePosition = !!existing && String(existing.position_id) === values.position_id;
  if (values.position_id && !samePosition && !getActiveMasterRows_(ss, SHEET.MASTER_POSITIONS).some(function (p) {
    return String(p.position_code) === values.position_id;
  })) errors.push('ตำแหน่งที่เลือกไม่ถูกต้อง (ไม่พบใน Master Data)');

  var sameSpecialty = samePosition && String(existing.specialty_id) === values.specialty_id;
  if (values.specialty_id && !sameSpecialty && !getActiveMasterRows_(ss, SHEET.MASTER_SPECIALTIES).some(function (s) {
    return String(s.specialty_code) === values.specialty_id && String(s.position_code) === values.position_id;
  })) errors.push('ด้าน/สาขาที่เลือกไม่ตรงกับตำแหน่ง');

  var sameTeam = samePosition && String(existing.team_code) === values.team_code;
  if (values.position_id && values.team_code && !sameTeam) {
    var duplicate = listCommitteeSetsSorted_(ss).filter(function (s) {
      if (s.committee_set_id === setId || String(s.position_id) !== values.position_id) return false;
      // ชีตเก็บรหัสอย่าง 1.1 เป็นตัวเลข ("1.10" จะกลายเป็น 1.1) จึงต้องเทียบแบบตัวเลขด้วย
      return typeof s.team_code === 'number' ? s.team_code === Number(values.team_code) : String(s.team_code).trim() === values.team_code;
    })[0];
    if (duplicate) {
      errors.push('รหัสทีม ' + values.team_code + ' มีอยู่แล้วในตำแหน่งนี้' + (duplicate.team_name ? ' (' + duplicate.team_name + ')' : '') +
        (duplicate.active ? '' : ' สถานะปิดใช้งาน'));
    }
  }

  var memberSheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  var knownIds = {};
  if (memberSheet) readSheetAsObjects_(memberSheet).forEach(function (m) { knownIds[m.member_id] = true; });
  if (setId) {
    var current = findAssignmentsBySetGroupedByRole_(ss, setId);
    Object.keys(current).forEach(function (role) { current[role].forEach(function (a) { knownIds[a.member_id] = true; }); });
  }
  var unknown = allIds.filter(function (id) { return !knownIds[id]; });
  if (unknown.length) errors.push('ไม่พบบุคคลในฐานข้อมูลกรรมการ: ' + unknown.join(', '));
  return errors;
}

/**
 * บันทึกชุดคณะกรรมการ 1 ชุดทั้งหมด (สเปคข้อ 8-15) — รับ e.parameter แบบ array ต่อ role (เช่น
 * member_ids_MEMBER[], member_ids_ASSISTANT_SECRETARY[] จาก dynamic rows ฝั่ง client) validate จำนวนสูงสุด +
 * ห้าม duplicate member_id ในชุดเดียวกันข้าม role (สเปคข้อ 6) ก่อน block save เขียนจริงด้วย diff (ไม่ลบแล้วสร้าง
 * ใหม่ทั้งหมด) เทียบ assignment เดิม active กับ desired set ใหม่ — เพิ่มที่ขาด/ปิดใช้งานที่ไม่อยู่ในชุดใหม่แล้ว
 * พร้อมเขียน AuditLog ทุกการเปลี่ยนแปลง (สเปคข้อ 16, reuse AuditLog เดิม ปล่อย work_id ว่าง)
 */
function performCommitteeSetSave_(ss, user, e) {
  // lock ครอบทั้งตรวจซ้ำ+เขียน กันกดบันทึกพร้อมกันแล้วได้ชุด/รหัสซ้ำ
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var result = saveCommitteeSetLocked_(ss, user, e);
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function saveCommitteeSetLocked_(ss, user, e) {
  var setId = String(e.parameter.committee_set_id || '').trim();
  var values = {
    position_id: String(e.parameter.position_id || '').trim(),
    specialty_id: String(e.parameter.specialty_id || '').trim(),
    team_code: String(e.parameter.team_code || '').trim(),
    team_name: String(e.parameter.team_name || '').trim(),
    active: e.parameter.active === '1', // checkbox ที่ไม่ติ๊กจะไม่ถูกส่งมาเลย (เดิมเทียบ 'false' ทำให้ปิดใช้งานไม่ได้)
  };

  var errors = [];
  if (!values.position_id) errors.push('กรุณาเลือกตำแหน่ง');
  if (!values.team_code) errors.push('กรุณาระบุรหัสทีม');

  // รวบรวม member_id ที่เลือกต่อ role_code จาก dynamic rows ฝั่ง client (ชื่อ field: member_ids_{ROLE_CODE}[])
  var assignedByRole = {};
  ROLE_CODES_.forEach(function (role) {
    var raw = (e.parameters && e.parameters['member_ids_' + role + '[]']) || [];
    var ids = (Array.isArray(raw) ? raw : [raw]).map(function (v) { return String(v || '').trim(); }).filter(Boolean);
    assignedByRole[role] = ids;
  });

  // ห้าม duplicate member_id ข้าม role เดียวกันในชุดนี้ (สเปคข้อ 6 — default ห้าม)
  var allIds = [];
  ROLE_CODES_.forEach(function (role) { assignedByRole[role].forEach(function (id) { allIds.push(id); }); });
  var dupSet = {};
  allIds.forEach(function (id) { dupSet[id] = (dupSet[id] || 0) + 1; });
  var dupNames = Object.keys(dupSet).filter(function (id) { return dupSet[id] > 1; });
  if (dupNames.length) {
    var member0 = findCommitteeMemberById_(ss, dupNames[0]);
    errors.push('พบบุคคลซ้ำในชุดเดียวกัน: ' + (member0 ? committeeMemberFullName_(member0) : dupNames[0]));
  }

  var existingSet = findCommitteeSetById_(ss, setId);
  errors = errors.concat(validateCommitteeSetReferences_(ss, setId, existingSet, values, allIds), validateCommitteeSetCardinality_(assignedByRole));
  if (errors.length) return { ok: false, errors: errors, values: values, assignedByRole: assignedByRole, isNew: !setId, committee_set_id: setId };

  ensureSheet_(ss, SHEET.COMMITTEE_SET, SHEET_HEADERS[SHEET.COMMITTEE_SET]);
  ensureSheet_(ss, SHEET.COMMITTEE_ASSIGNMENT, SHEET_HEADERS[SHEET.COMMITTEE_ASSIGNMENT]);
  var setSheet = ss.getSheetByName(SHEET.COMMITTEE_SET);
  var assignmentSheet = ss.getSheetByName(SHEET.COMMITTEE_ASSIGNMENT);
  var nowTs = now_();
  var userEmail = (user && user.user_email) || '';

  var isNew = !setId;
  if (isNew) {
    var allSets = readSheetAsObjects_(setSheet);
    var nextSetNum = allSets.length
      ? Math.max.apply(null, allSets.map(function (r) { return Number(String(r.committee_set_id).replace('CS', '')) || 0; })) + 1 : 1;
    setId = 'CS' + String(nextSetNum).padStart(4, '0');
    appendRowByHeader_(setSheet, SHEET_HEADERS[SHEET.COMMITTEE_SET],
      Object.assign({ committee_set_id: setId, created_at: nowTs, created_by: userEmail, updated_at: nowTs, updated_by: userEmail }, values));
  } else {
    // เขียนเฉพาะช่องที่เปลี่ยนจริง — กันรหัสทีมเดิมถูกแปลงชนิดข้อมูลจากการเขียนทับด้วยค่าเดียวกัน
    var changes = { updated_at: nowTs, updated_by: userEmail };
    Object.keys(values).forEach(function (key) { if (String(existingSet[key]) !== String(values[key])) changes[key] = values[key]; });
    updateRowByHeaderWhere_(setSheet, function (row) { return row.committee_set_id === setId; }, changes);
  }

  var existingAssignments = readSheetAsObjects_(assignmentSheet).filter(function (a) { return a.active && a.committee_set_id === setId; });
  var existingByRoleAndMember = {};
  existingAssignments.forEach(function (a) { existingByRoleAndMember[a.role_code + '||' + a.member_id] = a; });

  var allAssignmentRows = readSheetAsObjects_(assignmentSheet);
  var nextAssignmentNum = allAssignmentRows.length
    ? Math.max.apply(null, allAssignmentRows.map(function (r) { return Number(String(r.assignment_id).replace('CA', '')) || 0; })) + 1 : 1;

  var keptKeys = {};
  ROLE_CODES_.forEach(function (role) {
    var lastOrder = 0; // ต่อท้ายลำดับเดิมที่เหลืออยู่ คนที่เพิ่มใหม่จึงไม่แทรกก่อนคนเดิมหลังมีการลบ
    assignedByRole[role].forEach(function (memberId) {
      var key = role + '||' + memberId;
      keptKeys[key] = true;
      if (existingByRoleAndMember[key]) { // ไม่เปลี่ยน ไม่ต้อง audit
        lastOrder = Math.max(lastOrder, Number(existingByRoleAndMember[key].sort_order || 0));
        return;
      }
      lastOrder++;
      var assignmentId = 'CA' + String(nextAssignmentNum).padStart(5, '0');
      appendRowByHeader_(assignmentSheet, SHEET_HEADERS[SHEET.COMMITTEE_ASSIGNMENT], {
        assignment_id: assignmentId, committee_set_id: setId, member_id: memberId, role_code: role, sort_order: lastOrder,
        active: true, created_at: nowTs, created_by: userEmail, updated_at: nowTs, updated_by: userEmail,
      });
      nextAssignmentNum++;
      var memberRow = findCommitteeMemberById_(ss, memberId);
      writeCommitteeSetAuditLog_(ss, userEmail, (role === 'CHAIRMAN' ? 'CHANGE_CHAIRMAN' : role === 'SECRETARY' ? 'CHANGE_SECRETARY' : 'ADD_MEMBER'),
        setId, role, '', memberRow ? committeeMemberFullName_(memberRow) : memberId);
    });
  });

  existingAssignments.forEach(function (a) {
    var key = a.role_code + '||' + a.member_id;
    if (keptKeys[key]) return;
    updateRowByHeaderWhere_(assignmentSheet, function (row) { return row.assignment_id === a.assignment_id; }, { active: false, updated_at: nowTs, updated_by: userEmail });
    var memberRow = findCommitteeMemberById_(ss, a.member_id);
    writeCommitteeSetAuditLog_(ss, userEmail, 'REMOVE_MEMBER', setId, a.role_code, memberRow ? committeeMemberFullName_(memberRow) : a.member_id, '');
  });

  return { ok: true, committee_set_id: setId };
}

/** reuse writeAuditLog_ เดิม (Utils.gs, work_id-centric) — ปล่อย work_id ว่างสำหรับ action คณะกรรมการ (สเปคข้อ
 *  16/13 ของรายงาน) field_changed = "{committee_set_id}|{role_code}" ให้สืบย้อนได้ว่าแก้ชุดไหน/บทบาทไหน */
function writeCommitteeSetAuditLog_(ss, userEmail, action, setId, roleCode, oldValue, newValue) {
  writeAuditLog_(userEmail, action, '', setId + '|' + roleCode, oldValue, newValue);
}

/* ---------- Migration จาก CommitteeRoster (249 แถวที่ import ไปแล้วรอบก่อน) ---------- */

/** dedupe key คนในบุคลากร — ใช้ (ชื่อเต็ม+ตำแหน่งงาน+หน่วยงาน) ไม่ใช่ชื่ออย่างเดียว (คนชื่อซ้ำกันได้) */
function committeeMemberDedupeKey_(fullName, jobTitle, organization) {
  return [fullName, jobTitle, organization].map(function (s) { return String(s || '').trim(); }).join('||');
}

/** role เดิมจาก CommitteeRoster (ข้อความไทย) -> role_code ใหม่ (ปิด 4 ค่า) — "ไม่ระบุ" ไม่มีที่ไป (null) ตามที่
 *  ผู้ใช้ยืนยันแล้วว่าให้ Admin กำหนดเองทีหลัง ไม่เดาใส่ role ให้ */
function legacyRoleToRoleCode_(legacyRole) {
  var map = { 'ประธานกรรมการ': 'CHAIRMAN', 'กรรมการ': 'MEMBER', 'เลขานุการ': 'SECRETARY', 'ผู้ช่วยเลขานุการ': 'ASSISTANT_SECRETARY' };
  return map[legacyRole] || null;
}

/** map ชื่อ position_name -> position_code สร้างครั้งเดียว (2026-11-18 — เดิมอ่าน MasterPositions ทั้งชีตซ้ำ
 *  ทุกคณะใหม่ 39 ครั้ง เป็นส่วนหนึ่งของ root cause timeout ของ migrateCommitteeSetsFromRoster) ใช้คู่กับ
 *  resolvePositionIdFromLegacyProfession_ */
function buildPositionIdByNameMap_(ss) {
  var map = {};
  getActiveMasterRows_(ss, SHEET.MASTER_POSITIONS).forEach(function (p) { map[p.position_name] = p.position_code; });
  return map;
}

/** position_name (ข้อความไทยจาก CommitteeRoster.profession) -> position_id (MasterPositions.position_code) — รับ
 *  map ที่สร้างไว้แล้ว (buildPositionIdByNameMap_) ไม่อ่านชีตซ้ำทุกครั้ง ถ้าไม่เจอ fallback เป็นชื่อวิชาชีพเอง
 *  เป็น position_id ชั่วคราว — Admin ไปสร้าง MasterPositions จริงให้ตรงได้ทีหลัง */
function resolvePositionIdFromLegacyProfession_(positionIdByName, professionName) {
  return positionIdByName[professionName] || professionName;
}

/** map (position_code + "||" + specialty_name) -> specialty_code สร้างครั้งเดียว (2026-11-18 — เดิมอ่าน
 *  MasterSpecialties ทั้งชีตซ้ำทุกคณะใหม่ 39 ครั้ง อีกส่วนของ root cause timeout) ใช้คู่กับ
 *  resolveSpecialtyIdFromLegacyText_ */
function buildSpecialtyIdByKeyMap_(ss) {
  var map = {};
  getActiveMasterRows_(ss, SHEET.MASTER_SPECIALTIES).forEach(function (s) { map[s.position_code + '||' + s.specialty_name] = s.specialty_code; });
  return map;
}

/** specialty_id ต้องเป็น specialty_code จริง (FK ไป MasterSpecialties) ไม่ใช่ข้อความไทยตรงๆ — รับ map ที่สร้างไว้
 *  แล้ว (buildSpecialtyIdByKeyMap_) ถ้า MasterSpecialties ยังไม่มีรายการนี้ (Admin ยังไม่เพิ่ม) fallback เป็น
 *  ข้อความเดิมไปก่อน (เหมือน resolvePositionIdFromLegacyProfession_) — buildCommitteeLookupForRegisterForm_
 *  ฝั่งอ่านกลับก็ fallback แบบเดียวกัน (s.specialty_id ถ้าไม่เจอใน map) ให้ยังจับคู่ตอนลงทะเบียนได้แม้ยังไม่มี code */
function resolveSpecialtyIdFromLegacyText_(specialtyIdByKey, positionId, specialtyOrFieldText) {
  if (!specialtyOrFieldText) return '';
  return specialtyIdByKey[positionId + '||' + specialtyOrFieldText] || specialtyOrFieldText;
}

/** ขั้นที่ 1 (อ่านอย่างเดียว): รายงาน cardinality จริงของทุกคณะใน CommitteeRoster เทียบเกณฑ์ใหม่ + รายชื่อ
 *  "ไม่ระบุ" ที่ยังไม่มี role_code ไปได้ — ไม่เขียนอะไรเลย ใช้ตัดสินใจก่อน migrate จริง */
function analyzeCommitteeSetMigration() {
  var ss = getSpreadsheet_();
  var rosterSheet = ss.getSheetByName(SHEET.COMMITTEE_ROSTER);
  if (!rosterSheet) throw new Error('ไม่พบ CommitteeRoster — รัน migrateCommitteeRosterFromRelational() ก่อน');
  var rows = readSheetAsObjects_(rosterSheet).filter(function (r) { return r.active; });

  var byCode = {};
  rows.forEach(function (r) { (byCode[r.committee_code] = byCode[r.committee_code] || []).push(r); });

  var passCount = 0, failDetails = [];
  var unassignedCount = 0;
  Object.keys(byCode).forEach(function (code) {
    var assignedByRole = { CHAIRMAN: [], MEMBER: [], SECRETARY: [], ASSISTANT_SECRETARY: [] };
    byCode[code].forEach(function (r) {
      var roleCode = legacyRoleToRoleCode_(r.role);
      if (!roleCode) { unassignedCount++; return; }
      assignedByRole[roleCode].push(r.person_name);
    });
    var errs = validateCommitteeSetCardinality_(assignedByRole);
    if (errs.length) failDetails.push(code + ': ' + errs.join(', '));
    else passCount++;
  });

  Logger.log('=== analyzeCommitteeSetMigration สรุปรวม ===');
  Logger.log('ทั้งหมด ' + Object.keys(byCode).length + ' คณะ, ผ่านเกณฑ์ใหม่ครบ ' + passCount + ' คณะ, ไม่ผ่าน ' + failDetails.length + ' คณะ');
  Logger.log('รายชื่อที่ role="ไม่ระบุ" เดิม (ไม่ migrate เป็น role_code ไหน รอ Admin กำหนดทีหลัง): ' + unassignedCount + ' รายการ');
  Logger.log('=== คณะที่ยังไม่ผ่านเกณฑ์ (จะ migrate ได้ตามปกติ แต่ Admin ต้องเข้าไปแก้ให้ครบก่อนจะ Save ซ้ำได้) ===');
  failDetails.forEach(function (d) { Logger.log(d); });
}

/**
 * ขั้นที่ 1b (อ่านอย่างเดียว, 2026-11-18 — หลังรอบที่ migrateCommitteeSetsFromRoster() ชน execution timeout
 * กลางทาง): ตรวจสถานะปัจจุบันจริงของ CommitteeMember/CommitteeSet/CommitteeAssignment เทียบกับ CommitteeRoster
 * (ต้นทาง ไม่ถูกแตะโดย migration นี้เลย) ก่อนตัดสินใจ rerun — ไม่เขียน/ไม่ลบอะไรทั้งสิ้น รันจาก Editor แล้วอ่าน Log
 */
function diagnoseCommitteeSetMigrationState() {
  var ss = getSpreadsheet_();

  var rosterSheet = ss.getSheetByName(SHEET.COMMITTEE_ROSTER);
  var rosterRows = rosterSheet ? readSheetAsObjects_(rosterSheet).filter(function (r) { return r.active; }) : [];
  var distinctCodes = {};
  rosterRows.forEach(function (r) { distinctCodes[r.committee_code] = true; });
  var expectedAssignments = rosterRows.filter(function (r) { return legacyRoleToRoleCode_(r.role); }).length;
  Logger.log('=== CommitteeRoster (ต้นทางจริง — migration นี้ไม่แก้ชีตนี้เลย ยังสมบูรณ์เสมอ) ===');
  Logger.log('SOURCE ROSTER ROWS (active): ' + rosterRows.length);
  Logger.log('distinct committee_code (ควรได้ CommitteeSet เท่านี้ถ้าเขียนจบ): ' + Object.keys(distinctCodes).length);
  Logger.log('assignments ที่ควรมีถ้าเขียนจบสมบูรณ์ (ไม่รวม role="ไม่ระบุ"): ' + expectedAssignments);

  function reportSheet(label, sheetName, idField) {
    var sheet = ss.getSheetByName(sheetName);
    Logger.log('=== ' + label + ' (' + sheetName + ') — สถานะปัจจุบันจริงบนชีต ===');
    if (!sheet) { Logger.log('ไม่มีชีตนี้เลย'); return []; }
    var rows = readSheetAsObjects_(sheet);
    Logger.log('rows: ' + rows.length);
    var idCount = {};
    rows.forEach(function (r) { idCount[r[idField]] = (idCount[r[idField]] || 0) + 1; });
    var ids = Object.keys(idCount);
    var dup = ids.filter(function (id) { return idCount[id] > 1; });
    Logger.log('unique ' + idField + ': ' + ids.length + (dup.length ? (' | duplicate ' + idField + ': ' + dup.length + ' -> ' + dup.join(', ')) : ' | ไม่มี ID ซ้ำ'));
    return rows;
  }

  var members = reportSheet('CommitteeMember', SHEET.COMMITTEE_MEMBER, 'member_id');
  var sets = reportSheet('CommitteeSet', SHEET.COMMITTEE_SET, 'committee_set_id');
  var assignments = reportSheet('CommitteeAssignment', SHEET.COMMITTEE_ASSIGNMENT, 'assignment_id');

  var memberLogicalCount = {};
  members.forEach(function (m) {
    var fullName = [m.prefix, m.first_name, m.last_name].filter(function (s) { return s; }).join('');
    memberLogicalCount[committeeMemberDedupeKey_(fullName, m.job_title, m.organization)] =
      (memberLogicalCount[committeeMemberDedupeKey_(fullName, m.job_title, m.organization)] || 0) + 1;
  });
  var dupLogical = Object.keys(memberLogicalCount).filter(function (k) { return memberLogicalCount[k] > 1; });
  Logger.log('CommitteeMember duplicate logical record (ชื่อ+ตำแหน่ง+หน่วยงานเดียวกัน แต่ member_id คนละตัว): ' + dupLogical.length);

  var memberIds = {}; members.forEach(function (m) { memberIds[m.member_id] = true; });
  var setIds = {}; sets.forEach(function (s) { setIds[s.committee_set_id] = true; });
  var orphanMember = assignments.filter(function (a) { return !memberIds[a.member_id]; });
  var orphanSet = assignments.filter(function (a) { return !setIds[a.committee_set_id]; });
  Logger.log('CommitteeAssignment ที่ member_id หาไม่เจอใน CommitteeMember (orphan): ' + orphanMember.length +
    (orphanMember.length ? (' -> ' + orphanMember.slice(0, 20).map(function (a) { return a.assignment_id + '(' + a.member_id + ')'; }).join(', ')) : ''));
  Logger.log('CommitteeAssignment ที่ committee_set_id หาไม่เจอใน CommitteeSet (orphan): ' + orphanSet.length +
    (orphanSet.length ? (' -> ' + orphanSet.slice(0, 20).map(function (a) { return a.assignment_id + '(' + a.committee_set_id + ')'; }).join(', ')) : ''));

  Logger.log('=== สรุป: รอบที่ timeout เขียนไปถึงไหนก่อนตาย ===');
  Logger.log('CommitteeSet: ควรมี ' + Object.keys(distinctCodes).length + ' | มีจริงตอนนี้ ' + sets.length +
    (sets.length < Object.keys(distinctCodes).length ? ' <-- ไม่ครบ ยืนยันว่า timeout ตัดกลางช่วงเขียน CommitteeSet หรือก่อนหน้านั้น' : ' <-- ครบเท่าที่ควร (timeout ตัดในช่วง Member/Assignment ต่อไป)'));
  Logger.log('CommitteeMember: มีจริงตอนนี้ ' + members.length + ' แถว');
  Logger.log('CommitteeAssignment: มีจริงตอนนี้ ' + assignments.length + ' แถว (เต็มควรได้ ' + expectedAssignments + ')');

  var backups = ss.getSheets().map(function (s) { return s.getName(); })
    .filter(function (n) { return / backup \d{4}-\d{2}-\d{2} /.test(n); });
  Logger.log('=== Backup sheets ที่มีอยู่แล้ว (ไม่ถูกแตะ ไม่ถูกลบโดยฟังก์ชันนี้) ===');
  backups.forEach(function (n) { Logger.log(' - ' + n); });

  Logger.log('=== จบการตรวจ — อ่านอย่างเดียวทั้งหมด ไม่ได้แก้/ลบอะไรเลย ===');
}

/**
 * ขั้นที่ 2 (รันเองเท่านั้น): migrate จริงจาก CommitteeRoster -> CommitteeMember/CommitteeSet/CommitteeAssignment
 * (2026-11-18 แก้ timeout — ของเดิมเขียนทีละแถวด้วย appendRowByHeader_ ~400 ครั้ง + อ่าน MasterPositions/
 * MasterSpecialties ทั้งชีตซ้ำทุกคณะใหม่ 39 ครั้ง = เกิน execution limit รอบนี้: 1) คำนวณทุกอย่างในหน่วยความจำ
 * ก่อนทั้งหมด (ยังไม่แตะชีตเลย) 2) validate orphan FK ให้เป็น 0 ก่อนเขียน ถ้าพบ throw ทันทีไม่เขียนอะไรเลย (ชีตเดิม
 * ปลอดภัย) 3) สำรองของเดิม (เผมื่อมี ไม่ว่าจะเป็นข้อมูลรอบก่อนที่สมบูรณ์หรือ partial จาก timeout ก็ตาม) 4) เขียนจริง
 * ด้วย writeRowsBatch_ (setValues ครั้งเดียวต่อชีต) แทน appendRow ทีละแถว ล้าง+เขียนใหม่ทั้งหมดทุกครั้ง = ยัง
 * idempotent เหมือนเดิม (คำนวณจาก CommitteeRoster ต้นทางล้วนๆ ไม่สนใจสถานะเดิมของ 3 ชีตนี้เลย แม้จะเป็น partial
 * จาก timeout รอบก่อนก็ตาม — ปลอดภัย rerun ได้โดยไม่ต้อง fix partial state ก่อน) role="ไม่ระบุ" เดิมไม่ migrate เป็น
 * assignment ไหนเลย (ไม่เดา role ให้) ไม่ validate cardinality block ตอน migrate (ตามที่ผู้ใช้ยืนยันแล้ว "ให้ Admin
 * แก้เองทีละคนทีหลัง" — validate บังคับเฉพาะตอน Admin กด Save ชุดนั้นใหม่เท่านั้น) ไม่เรียก migrateAddWorksColumns_()/
 * migrateAddCommitteeSetIdColumn() เองเด็ดขาด — ต้องให้ผู้ใช้สั่งรันเองแยกหลัง validate ผ่านแล้วเท่านั้น
 */
function migrateCommitteeSetsFromRoster() {
  var ss = getSpreadsheet_();
  var rosterSheet = ss.getSheetByName(SHEET.COMMITTEE_ROSTER);
  if (!rosterSheet) throw new Error('ไม่พบ CommitteeRoster — รัน migrateCommitteeRosterFromRelational() ก่อน');
  var rows = readSheetAsObjects_(rosterSheet).filter(function (r) { return r.active; })
    .sort(function (a, b) { return Number(a.sequence || 0) - Number(b.sequence || 0); });

  // อ่าน master data ครั้งเดียว (ไม่อ่านซ้ำทุกคณะ) — ส่วนหลักของการแก้ timeout
  var positionIdByName = buildPositionIdByNameMap_(ss);
  var specialtyIdByKey = buildSpecialtyIdByKeyMap_(ss);

  var nowTs = now_();
  var memberIdByDedupeKey = {};
  var memberRows = [], setRows = [], assignmentRows = [];
  var memberNum = 1, setNum = 1, assignmentNum = 1;
  var setIdByCommitteeCode = {};
  var unassignedCount = 0;

  // ===== ขั้น 1: คำนวณทุกอย่างในหน่วยความจำล้วนๆ — ยังไม่แตะชีตเลยจนถึงจุดนี้ =====
  rows.forEach(function (r) {
    if (!setIdByCommitteeCode[r.committee_code]) {
      var setId = 'CS' + String(setNum).padStart(4, '0');
      setIdByCommitteeCode[r.committee_code] = setId;
      var positionId = resolvePositionIdFromLegacyProfession_(positionIdByName, r.profession);
      // r.field fallback ถ้า r.specialty ว่าง (เช่น ทันตแพทย์ "ด้านทันตกรรม" ไม่มีคำว่า "สาขา" parse ได้แค่ field)
      // ตรงกับ priority เดิมที่ resolveCommitteeForRegistration_ ใช้มาตลอด "r.specialty || r.field" — ไม่ทำแบบนี้
      // DENTIST-2.1/2.2 จะแยกกันไม่ได้ ตกไปโหมด manual ทั้งคู่ ทั้งที่ของเดิมแยกด้วย field ได้แม่นยำอยู่แล้ว
      var specialtyOrFieldText = r.specialty || r.field || '';
      setRows.push({
        committee_set_id: setId, position_id: positionId,
        specialty_id: resolveSpecialtyIdFromLegacyText_(specialtyIdByKey, positionId, specialtyOrFieldText),
        team_code: r.team_no, team_name: r.committee_code,
        active: true, created_at: nowTs, created_by: 'migration', updated_at: nowTs, updated_by: 'migration',
      });
      setNum++;
    }
    var setId = setIdByCommitteeCode[r.committee_code];

    var roleCode = legacyRoleToRoleCode_(r.role);
    if (!roleCode) { unassignedCount++; return; }

    var dedupeKey = committeeMemberDedupeKey_(r.person_name, r.job_title, r.organization);
    var memberId = memberIdByDedupeKey[dedupeKey];
    if (!memberId) {
      memberId = 'CM' + String(memberNum).padStart(4, '0');
      var split = splitThaiPersonName_(r.person_name, r.entity_type);
      memberRows.push({
        member_id: memberId, prefix: split.prefix, first_name: split.firstName, last_name: split.lastName,
        job_title: r.job_title, organization: r.organization, province: '', phone: '', entity_type: r.entity_type,
        active: true, created_at: nowTs, updated_at: nowTs,
      });
      memberIdByDedupeKey[dedupeKey] = memberId;
      memberNum++;
    }

    assignmentRows.push({
      assignment_id: 'CA' + String(assignmentNum).padStart(5, '0'), committee_set_id: setId, member_id: memberId,
      role_code: roleCode, sort_order: r.sequence, active: true,
      created_at: nowTs, created_by: 'migration', updated_at: nowTs, updated_by: 'migration',
    });
    assignmentNum++;
  });

  // ===== ขั้น 2: validate FK ให้เป็น 0 ก่อนเขียนจริง — ถ้าพบ throw ทันที (ชีตเดิมยังไม่ถูกแตะ ปลอดภัย) =====
  var setIdSet = {}; setRows.forEach(function (s) { setIdSet[s.committee_set_id] = true; });
  var memberIdSet = {}; memberRows.forEach(function (m) { memberIdSet[m.member_id] = true; });
  var orphanSetCount = 0, orphanMemberCount = 0;
  assignmentRows.forEach(function (a) {
    if (!setIdSet[a.committee_set_id]) orphanSetCount++;
    if (!memberIdSet[a.member_id]) orphanMemberCount++;
  });
  if (orphanSetCount || orphanMemberCount) {
    throw new Error('migrateCommitteeSetsFromRoster: พบ FK ไม่ถูกต้องก่อนเขียน (orphan set=' + orphanSetCount +
      ', orphan member=' + orphanMemberCount + ') — ยกเลิกทั้งหมด ไม่เขียนอะไรเลย เป็นบั๊กในโค้ด ไม่ใช่ปัญหาข้อมูล');
  }

  // ===== ขั้น 3: สำรองของเดิม (ไม่ว่าจะเป็นข้อมูลสมบูรณ์รอบก่อนหรือ partial จาก timeout ก็ตาม) =====
  var targetSheetNames = [SHEET.COMMITTEE_MEMBER, SHEET.COMMITTEE_SET, SHEET.COMMITTEE_ASSIGNMENT];
  var backupSuffix = ' backup ' + Utilities.formatDate(nowTs, Session.getScriptTimeZone() || 'Asia/Bangkok', 'yyyy-MM-dd HHmmss');
  targetSheetNames.forEach(function (name) {
    var existing = ss.getSheetByName(name);
    if (existing && existing.getLastRow() > 1) {
      var backup = existing.copyTo(ss);
      backup.setName((name + backupSuffix).substring(0, 100));
      Logger.log('สำรอง "' + name + '" ไว้ที่ "' + backup.getName() + '" (' + (existing.getLastRow() - 1) + ' แถวเดิม)');
    }
  });

  // ===== ขั้น 4: เขียนจริงแบบ batch ครั้งเดียวต่อชีต (setValues) — ไม่ appendRow ทีละแถวอีกต่อไป =====
  writeRowsBatch_(ss, SHEET.COMMITTEE_MEMBER, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER], memberRows);
  writeRowsBatch_(ss, SHEET.COMMITTEE_SET, SHEET_HEADERS[SHEET.COMMITTEE_SET], setRows);
  writeRowsBatch_(ss, SHEET.COMMITTEE_ASSIGNMENT, SHEET_HEADERS[SHEET.COMMITTEE_ASSIGNMENT], assignmentRows);

  // ===== ขั้น 5: validate cardinality หลังเขียน (Warning เท่านั้น ไม่ throw — ตามที่ยืนยันแล้วไม่ block migration) =====
  var assignedBySet = {};
  assignmentRows.forEach(function (a) {
    var byRole = assignedBySet[a.committee_set_id] = assignedBySet[a.committee_set_id] ||
      { CHAIRMAN: [], MEMBER: [], SECRETARY: [], ASSISTANT_SECRETARY: [] };
    byRole[a.role_code].push(a.member_id);
  });
  var cardinalityWarnings = [];
  setRows.forEach(function (s) {
    var byRole = assignedBySet[s.committee_set_id] || { CHAIRMAN: [], MEMBER: [], SECRETARY: [], ASSISTANT_SECRETARY: [] };
    var errs = validateCommitteeSetCardinality_(byRole);
    if (errs.length) cardinalityWarnings.push(s.team_name + ': ' + errs.join(', '));
  });

  Logger.log('=== migrateCommitteeSetsFromRoster เสร็จสมบูรณ์ (เขียนแบบ batch ครั้งเดียวต่อชีต ไม่ใช้ appendRow ทีละแถวแล้ว) ===');
  Logger.log('--- RECONCILIATION ---');
  Logger.log('SOURCE ROSTER ROWS: ' + rows.length);
  Logger.log('UNIQUE MEMBERS: ' + memberRows.length);
  Logger.log('COMMITTEE SETS: ' + setRows.length);
  Logger.log('ASSIGNMENTS: ' + assignmentRows.length);
  Logger.log('DUPLICATES: 0 (ล้าง+เขียนใหม่ทั้งชีตทุกครั้ง ไม่มี append ซ้ำ)');
  Logger.log('SKIPPED (role="ไม่ระบุ" เดิม รอ Admin กำหนด role เอง): ' + unassignedCount + ' — ดู CommitteeRoster.role="ไม่ระบุ" ตรงๆ');
  Logger.log('CONFLICTS/UNMATCHED (orphan FK — ต้องเป็น 0 เสมอเพราะ validate ไปแล้วก่อนเขียน): set=' + orphanSetCount + ', member=' + orphanMemberCount);
  Logger.log('WARNING — คณะที่ยังไม่ผ่านเกณฑ์ cardinality ใหม่ (migrate ได้ปกติ แต่ Admin ต้องแก้ให้ครบก่อน Save ซ้ำ): ' + cardinalityWarnings.length + ' คณะ');
  cardinalityWarnings.forEach(function (w) { Logger.log(' - ' + w); });
  Logger.log('=== ยังไม่ได้รัน migrateAddWorksColumns_()/migrateAddCommitteeSetIdColumn() ให้เองนะ ต้องรันแยกเองอีกที ===');
}

/* ===== WorkCommitteeSnapshot (2026-11-18) — สเปคข้อ 19/20/21 ===== */

/**
 * เขียน snapshot รายชื่อคณะกรรมการ ณ ขณะบันทึกผลงาน — เรียกครั้งเดียวจาก registerNewWork_ (Register.gs) เท่านั้น
 * ทันทีหลัง appendRow ของ Works สำเร็จ ไม่เขียนซ้ำ/ไม่แก้ย้อนหลังแม้ Admin เปลี่ยนชุดภายหลัง (สเปคข้อ 20 —
 * "ปี 2569 นาย A เป็นประธาน...Record ปี 2569 ต้องยังแสดงนาย A") committeeSetId ว่าง = ไม่เขียนอะไร (ตำแหน่งนั้น
 * ยังไม่มีชุดคณะกรรมการในระบบ ปล่อยว่างไว้ตามที่ resolveCommitteeForRegistration_ อนุญาตโหมด 'none' อยู่แล้ว)
 */
function writeWorkCommitteeSnapshot_(ss, workId, committeeSetId) {
  if (!committeeSetId) return;
  var assignmentSheet = ss.getSheetByName(SHEET.COMMITTEE_ASSIGNMENT);
  if (!assignmentSheet) return;
  var memberSheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  var membersById = {};
  if (memberSheet) readSheetAsObjects_(memberSheet).forEach(function (m) { membersById[m.member_id] = m; });

  var assignments = readSheetAsObjects_(assignmentSheet)
    .filter(function (a) { return a.active && a.committee_set_id === committeeSetId; })
    .sort(function (a, b) { return Number(a.sort_order || 0) - Number(b.sort_order || 0); });
  if (!assignments.length) return;

  var snapshotSheet = ensureSheet_(ss, SHEET.WORK_COMMITTEE_SNAPSHOT, SHEET_HEADERS[SHEET.WORK_COMMITTEE_SNAPSHOT]);
  var nowTs = now_();
  assignments.forEach(function (a, idx) {
    var member = membersById[a.member_id];
    appendRowByHeader_(snapshotSheet, SHEET_HEADERS[SHEET.WORK_COMMITTEE_SNAPSHOT], {
      snapshot_id: 'WCS' + workId.replace(/-/g, '').substring(0, 12) + '-' + String(idx + 1).padStart(2, '0'),
      work_id: workId, committee_set_id: committeeSetId, assignment_id: a.assignment_id, role_code: a.role_code,
      member_name_snapshot: member ? committeeMemberFullName_(member) : '',
      position_snapshot: member ? member.job_title : '', organization_snapshot: member ? member.organization : '',
      sort_order: a.sort_order, created_at: nowTs,
    });
  });
}

/**
 * อ่าน snapshot ของงาน 1 งาน จัดกลุ่มตาม role_code — คืน map ครบทุก role_code เสมอ {CHAIRMAN:[],MEMBER:[],
 * SECRETARY:[],ASSISTANT_SECRETARY:[]} แต่ละคน {name,title,org} (รูปแบบเดียวกับ roster ที่
 * buildCommitteeLookupForRegisterForm_ ใช้ให้ฟอร์มลงทะเบียน — สมมาตรกัน ผู้เรียกฝั่ง Success Page ใช้ renderer
 * เดียวกันได้) 2026-11-18 รอบ 2 — เปลี่ยนจาก array-of-groups (เฉพาะ role ที่มีคน) เป็น map ครบทุก role_code เสมอ
 * เพราะ Success Page ต้องแสดง "ยังไม่ได้กำหนด" สำหรับ role ที่ไม่มีคนด้วย (ยังไม่มีผู้เรียกจริงก่อนหน้านี้ ปลอดภัย
 * ที่จะเปลี่ยน shape) ทุก role_code ว่าง [] (ไม่ null) ถ้างานนี้ไม่มี snapshot เลย — ผู้เรียกเช็ค legacy fallback เอง
 */
function findWorkCommitteeSnapshotGrouped_(ss, workId) {
  var roster = { CHAIRMAN: [], MEMBER: [], SECRETARY: [], ASSISTANT_SECRETARY: [] };
  if (!workId) return roster;
  var sheet = ss.getSheetByName(SHEET.WORK_COMMITTEE_SNAPSHOT);
  if (!sheet) return roster;
  var rows = readSheetAsObjects_(sheet).filter(function (r) { return r.work_id === workId; })
    .sort(function (a, b) { return Number(a.sort_order || 0) - Number(b.sort_order || 0); });
  rows.forEach(function (r) {
    if (!roster[r.role_code]) return;
    roster[r.role_code].push({ name: r.member_name_snapshot, title: r.position_snapshot, org: r.organization_snapshot });
  });
  return roster;
}

/**
 * ผู้รับผิดชอบสำหรับ Success Page — อ่านจาก WorkCommitteeSnapshot เป็นหลัก (สเปคข้อ 7: ห้ามใช้ CommitteeSet/
 * CommitteeAssignment/CommitteeMember เป็น source หลักของหน้านี้ ต้อง freeze ณ วันที่ลงทะเบียน) งานเก่าที่ไม่มี
 * snapshot เลย (ลงทะเบียนก่อนฟีเจอร์นี้มีผล) fallback ไปที่ findCommitteeRosterByCode_ เดิม (CommitteeRoster, ตาม
 * committee_code) + log "LEGACY_COMMITTEE_FALLBACK" ตามสเปคข้อ 15 — คืน { roster, legacyFallback }
 */
function resolveCommitteeRosterForSuccessPage_(ss, work) {
  var roster = findWorkCommitteeSnapshotGrouped_(ss, work.work_id);
  var hasSnapshot = ROLE_CODES_.some(function (rc) { return roster[rc].length > 0; });
  // งานที่ผูกชุดไว้แต่ชุดยังไม่มีรายชื่อเลย ณ วันลงทะเบียน ต้องแสดงว่าง ห้าม fallback ไปรายชื่อเก่าจาก CommitteeRoster
  if (hasSnapshot || work.committee_set_id) return { roster: roster, legacyFallback: false };

  Logger.log('LEGACY_COMMITTEE_FALLBACK: work_id=' + work.work_id + ' ไม่มี WorkCommitteeSnapshot — ใช้ CommitteeRoster (committee_code=' + work.committee_code + ') แทน');
  var legacyGroups = findCommitteeRosterByCode_(ss, work.committee_code);
  var legacyEntriesByLabel = {};
  legacyGroups.forEach(function (g) { legacyEntriesByLabel[g.role] = g.entries; });
  var fallbackRoster = { CHAIRMAN: [], MEMBER: [], SECRETARY: [], ASSISTANT_SECRETARY: [] };
  ROLE_CODES_.forEach(function (rc) {
    fallbackRoster[rc] = (legacyEntriesByLabel[ROLE_CODE_DISPLAY_TH_[rc]] || [])
      .map(function (e) { return { name: e.name, title: e.jobTitle, org: e.organization }; });
  });
  return { roster: fallbackRoster, legacyFallback: true };
}
