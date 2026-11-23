/**
 * นำเข้าโครงสร้างคณะกรรมการ/ประธาน/เลขานุการ/ผู้ช่วยเลขานุการ จาก Google Sheet ชุดล่าสุด (2026-09-16 รอบ 2) —
 * ชีต "CommitteeImport" (คัดลอกมาจากแท็บ "กรรมการ" ของไฟล์ 1อวช140969.xlsx โดยผู้ใช้เอง วางเป็นแท็บใหม่ใน
 * สเปรดชีตฐานข้อมูลจริง — ไม่มีชีตชื่อ "ประธาน"/"เลขา"/"เลขา2" อยู่ในระบบจริงมาก่อน จึงสร้างชีตใหม่คู่ขนานทั้งหมด
 * ไม่มีอะไรถูกทับ/ลบ) โครงสร้างต้นฉบับเป็นรายงาน 3 ชั้น ไม่ใช่ตารางเรียบ:
 *   (1) แถวหัวข้อวิชาชีพ "N. ตำแหน่ง...ชำนาญการพิเศษ" (คอลัมน์ A)
 *   (2) แถวหัวข้อคณะ "คณะที่ N [วิชาชีพ] (ด้าน... สาขา...)" + "ทีม N.M" (คอลัมน์ E) — วิชาชีพที่มีคณะเดียว
 *       (ไม่แบ่งย่อย) ไม่มีแถวนี้ ใช้ "ทีม N" ตรงแถวหัวข้อวิชาชีพแทน
 *   (3) แถวสมาชิก: ลำดับ(A), ชื่อ(B), นามสกุล(C), ตำแหน่ง/วุฒิบัตร(D), หน่วยงาน(E), บทบาท(F: ประธานกรรมการ/
 *       กรรมการ), ว่าง(G), ชื่อเลขา(H), ตำแหน่งเลขา(I), หน่วยงานเลขา(J), บทบาทเลขา(K: เลขานุการ/ผู้ช่วยเลขานุการ)
 *       — คอลัมน์ H-K กระจายไม่สม่ำเสมอ (ไม่ครบทุกแถวในคณะเดียวกัน) ต้องรวบรวมจากทุกแถวในคณะนั้น
 *
 * เลขวิชาชีพ (PROFESSION_BY_NUMBER_) ยืนยันจาก header จริงในไฟล์ (2026-09-15 export, 15 วิชาชีพ, 196 แถว) —
 * ไม่ใช่การเดา แก้ไขจากที่เข้าใจผิดก่อนหน้า (ทีม 4.x คือ "พยาบาลวิชาชีพ" ไม่ใช่ "นักจัดการงานทั่วไป")
 * วิชาชีพ 5,9,11,12,13 (นักรังสีการแพทย์/นักสาธารณสุข/นักวิชาการพัสดุ/นักวิชาการเงินและบัญชี/นักวิเคราะห์
 * นโยบายและแผน) ยังไม่มีใน MasterPositions ปัจจุบัน — เก็บเป็น text อิสระในรอบนี้ ไม่แตะ MasterPositions/ฟอร์ม
 * ลงทะเบียน (นอกขอบเขตที่ตกลงไว้รอบนี้)
 *
 * ลำดับการทำงาน (ห้ามข้ามขั้นตอน): analyzeCommitteeStructure() (+ analyzeChairData()/analyzeSecretaryData()/
 * analyzeSecretaryMapping() แยกดูเฉพาะส่วน) -> previewCommitteeMigration() (เขียนชีต CommitteeMigrationPreview
 * ให้ตรวจ ไม่แตะข้อมูลจริง) -> ผู้ใช้ตรวจสอบเอง -> migrateChairMaster()/migrateSecretaryMaster()/
 * migrateCommitteeSecretaryMap() (รันเองเท่านั้น ห้าม auto-run, ปลอดภัยรันซ้ำได้)
 */

var COMMITTEE_SHEET_NAME_ = 'CommitteeImport';
var COMMITTEE_PREVIEW_SHEET_NAME_ = 'CommitteeMigrationPreview';
var COMMITTEE_COL_ = { SEQ: 0, FIRST: 1, LAST: 2, TITLE: 3, ORG: 4, ROLE: 5, SEC_NAME: 7, SEC_POSITION: 8, SEC_ORG: 9, SEC_ROLE: 10 };

/** เลขวิชาชีพ -> ชื่อวิชาชีพ ยืนยันจาก header จริงในชีต "กรรมการ" (ไม่ใช่เดา — ดู docstring บนไฟล์) */
var PROFESSION_BY_NUMBER_ = {
  1: 'นายแพทย์', 2: 'ทันตแพทย์', 3: 'เภสัชกร', 4: 'พยาบาลวิชาชีพ', 5: 'นักรังสีการแพทย์',
  6: 'นักเทคนิคการแพทย์', 7: 'นักกายภาพบำบัด', 8: 'นักวิทยาศาสตร์การแพทย์', 9: 'นักสาธารณสุข',
  10: 'นักวิชาการสาธารณสุข', 11: 'นักวิชาการพัสดุ', 12: 'นักวิชาการเงินและบัญชี',
  13: 'นักวิเคราะห์นโยบายและแผน', 14: 'นักจัดการงานทั่วไป', 15: 'นักทรัพยากรบุคคล',
};

/** อ่านชีต CommitteeImport ทั้งชีตเป็น array of array ดิบ (A:K) */
function readCommitteeImportRaw_(ss) {
  var sheet = ss.getSheetByName(COMMITTEE_SHEET_NAME_);
  if (!sheet) throw new Error('ไม่พบชีต "' + COMMITTEE_SHEET_NAME_ + '" — คัดลอกแท็บ "กรรมการ" จาก Excel มาวางเป็นแท็บนี้ก่อน');
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1) return [];
  return sheet.getRange(1, 1, lastRow, lastCol).getValues();
}

/** แยก "(ด้านX สาขาY)" หรือ "(ด้านX)" เป็น {field, specialty} — คืนค่าว่างทั้งคู่ถ้าไม่มีวงเล็บ */
function parseFieldSpecialtyText_(parenText) {
  if (!parenText) return { field: '', specialty: '' };
  var m = parenText.match(/ด้าน([^ก-๙]*[ก-๙\s-]*?)(?:\s*สาขา(.+))?$/);
  if (!m) return { field: parenText.trim(), specialty: '' };
  return { field: (m[1] || '').trim(), specialty: (m[2] || '').trim() };
}

/**
 * Parse CommitteeImport ทั้งชีตเป็น array ของกลุ่มคณะ — 1 กลุ่ม = 1 คณะจริง (มีได้ทั้งแบบแบ่งย่อย "คณะที่ N"
 * และแบบวิชาชีพเดียวไม่แบ่งย่อย) แต่ละกลุ่มมี chair (ประธาน), members (กรรมการ), secretaries (เลขา+ผู้ช่วย
 * รวมทุกแถวในกลุ่มเพราะข้อมูลกระจายไม่สม่ำเสมอ) — ไม่เขียนอะไร แค่ parse อย่างเดียว
 */
function buildCommitteeGroups_(rows) {
  var groups = [];
  var current = null;
  var currentProfessionNo = null;

  function startGroup(professionNo, subTeamText, teamNo, field, specialty) {
    current = {
      professionNo: professionNo,
      profession: PROFESSION_BY_NUMBER_[professionNo] || ('วิชาชีพลำดับ ' + professionNo + ' (ไม่พบชื่อ)'),
      subTeamText: subTeamText, teamNo: teamNo, field: field, specialty: specialty,
      chair: null, members: [], secretaries: [],
    };
    groups.push(current);
  }

  rows.forEach(function (r) {
    var a = String(r[0] || '').trim();

    var profMatch = a.match(/^(\d+)\.\s*ตำแหน่ง(.+?)ชำนาญการพิเศษ\s*$/);
    if (profMatch) {
      currentProfessionNo = Number(profMatch[1]);
      current = null; // รอแถว "คณะที่ N" หรือแถวสมาชิกโดยตรง (กรณีวิชาชีพเดียวไม่แบ่งย่อย — ดูด้านล่าง)
      return;
    }

    // team_no คำนวณจาก "เลขวิชาชีพ.เลขคณะย่อย" (ทั้งคู่เป็นจำนวนเต็มล้วนที่ parse จากข้อความหัวข้อได้แม่นยำ 100%)
    // ไม่พึ่งข้อความ "ทีม X.Y" ในคอลัมน์ E อีกต่อไป (2026-09-16 แก้บั๊กจริง) — คอลัมน์ E เก็บเป็น text "ทีม 1.10"
    // ในไฟล์ต้นฉบับจริง แต่หลังผู้ใช้คัดลอกผ่าน Excel/Google Sheets ไปวางในชีต CommitteeImport เจอค่าเพี้ยนเป็น
    // "1.1" (ตัดเลข 0 ท้ายทศนิยม) แม้ตั้ง numberFormat เป็น text ไว้ก่อนเขียนแล้วก็ตาม — คำนวณเองจาก int 2 ตัว
    // ที่เชื่อถือได้กว่าแทนเลย ไม่ต้องพึ่งข้อความคอลัมน์ E เลยสักจุด
    var committeeMatch = a.match(/^คณะที่\s*(\d+)(?:\s+(.+))?$/);
    if (committeeMatch && currentProfessionNo !== null) {
      var parenMatch = (committeeMatch[2] || '').match(/\(([^)]+)\)/);
      var fs = parseFieldSpecialtyText_(parenMatch ? parenMatch[1] : '');
      startGroup(currentProfessionNo, committeeMatch[1], currentProfessionNo + '.' + committeeMatch[1], fs.field, fs.specialty);
      return;
    }

    if (!current) {
      // ไม่มีแถว "คณะที่" มาก่อนเลย — ถ้าเจอแถวสมาชิก (ลำดับเป็นตัวเลขล้วน) แปลว่าวิชาชีพนี้มีคณะเดียว ไม่แบ่งย่อย
      // เปิดกลุ่มทันทีด้วย team_no = เลขวิชาชีพเฉยๆ (ไม่มีทศนิยม) ไม่ต้องอ่านคอลัมน์ E เช่นกัน
      if (currentProfessionNo !== null && /^\d+$/.test(a)) {
        startGroup(currentProfessionNo, '', String(currentProfessionNo), '', '');
      } else {
        return;
      }
    }
    var seq = a;
    if (!/^\d+$/.test(seq)) return; // ไม่ใช่แถวสมาชิก (เช่นแถวว่างคั่นกลาง)

    var memberName = (String(r[COMMITTEE_COL_.FIRST] || '').trim() + ' ' + String(r[COMMITTEE_COL_.LAST] || '').trim()).trim();
    var memberRole = String(r[COMMITTEE_COL_.ROLE] || '').trim();
    if (memberName) {
      if (memberRole === 'ประธานกรรมการ' && !current.chair) {
        current.chair = { name: memberName, position: String(r[COMMITTEE_COL_.TITLE] || '').trim(), org: String(r[COMMITTEE_COL_.ORG] || '').trim() };
      } else if (memberRole === 'กรรมการ') {
        current.members.push(memberName);
      }
    }
    var secName = String(r[COMMITTEE_COL_.SEC_NAME] || '').trim();
    var secRole = String(r[COMMITTEE_COL_.SEC_ROLE] || '').trim();
    if (secName && (secRole === 'เลขานุการ' || secRole === 'ผู้ช่วยเลขานุการ')) {
      current.secretaries.push({
        name: secName, position: String(r[COMMITTEE_COL_.SEC_POSITION] || '').trim(),
        org: String(r[COMMITTEE_COL_.SEC_ORG] || '').trim(), role: secRole,
      });
    }
  });

  return groups;
}

/** รหัสตำแหน่งจาก MasterPositions ถ้ามี ไม่งั้นใช้ PROF{N} (วิชาชีพที่ยังไม่มีใน MasterPositions) */
function committeeProfessionCode_(ss, professionNo, professionName) {
  var positions = getActiveMasterRows_(ss, SHEET.MASTER_POSITIONS);
  var match = positions.filter(function (p) { return p.position_name === professionName; })[0];
  return match ? match.position_code : ('PROF' + professionNo);
}

function committeeCode_(ss, group) {
  return committeeProfessionCode_(ss, group.professionNo, group.profession) + '-' + group.teamNo;
}

/**
 * เขียนค่า team_no ลงเซลล์เดียวแบบ Text บังคับ — ต้องเรียกทันทีหลัง appendRow ของแถวนั้น (ไม่ใช่ตั้ง format
 * ล่วงหน้าทั้งคอลัมน์แล้วค่อย appendRow) เพราะพิสูจน์แล้วจากข้อมูลจริงบน production (2026-09-16) ว่า
 * sheet.appendRow() ไม่เคารพ numberFormat '@' ที่ตั้งไว้ล่วงหน้า — Sheets auto-detect ค่าที่ appendRow เขียน
 * เป็นตัวเลขเสมอแล้วตัดเลข 0 ท้ายทิ้ง (เช่น "1.10" กลายเป็น 1.1 ชนกับคณะที่ 1.1 จริง) ทางเดียวที่ยืนยันได้ผลจริง
 * คือ setNumberFormat('@') แล้ว setValue() ต่อบน Range เดียวกันทันที (chain เดียวกัน ไม่ผ่าน appendRow)
 */
function writeTeamNoCell_(sheet, headers, row, teamNo) {
  var col = headers.indexOf('team_no') + 1;
  if (col > 0) sheet.getRange(row, col).setNumberFormat('@').setValue(String(teamNo));
}

/** key สำหรับกันเลขาซ้ำ (ห้ามใช้ชื่ออย่างเดียว — ตามที่ผู้ใช้กำหนด ข้อ 18) */
function secretaryDedupeKey_(name, position, org) {
  return [name, position, org].map(function (s) { return String(s || '').trim(); }).join('||');
}

/** map key เลขา (name+position+org) -> secretary_id ที่มีอยู่แล้วในชีต SecretaryMaster จริง (idempotent lookup)
 *  ensureSheet_ ก่อนเสมอ (ชีต production เดิมติดตั้งก่อนเพิ่ม SHEET.SECRETARY_MASTER — installSystem() เดิม
 *  ไม่เคยรันซ้ำหลังเพิ่ม key นี้ สร้างชีตไม่ทัน) กันพังตอนเรียกจาก preview/analyze ก่อนรัน migrate ครั้งแรก */
function buildExistingSecretaryIndex_(ss) {
  var index = {};
  var sheet = ensureSheet_(ss, SHEET.SECRETARY_MASTER, SHEET_HEADERS[SHEET.SECRETARY_MASTER]);
  readSheetAsObjects_(sheet).forEach(function (row) {
    index[secretaryDedupeKey_(row.name, row.position, row.organization)] = row.secretary_id;
  });
  return index;
}

/** ขั้นที่ 1a: วิเคราะห์ประธาน — log จำนวนคณะ/ประธาน unique/คณะที่ไม่มีชื่อจริง */
function analyzeChairData() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var uniqueChairs = {}; var noChairName = 0;
  groups.forEach(function (g) {
    if (!g.chair) { noChairName++; return; }
    // ชื่อที่เป็นตำแหน่งลอยๆ (ไม่มีชื่อจริง) เช่น "ผู้อำนวยการโรงพยาบาลสิชล" — ตรวจง่ายๆ ด้วยการไม่มีคำนำหน้า นาย/นาง/นางสาว
    var looksLikeTitleOnly = !/^(นาย|นาง|นางสาว)/.test(g.chair.name);
    if (looksLikeTitleOnly) noChairName++;
    uniqueChairs[g.chair.name] = true;
  });
  Logger.log('=== analyzeChairData: พบ ' + groups.length + ' คณะ, ประธาน unique ' + Object.keys(uniqueChairs).length +
    ' คน, คณะที่ประธานเป็นตำแหน่งลอยๆ ไม่มีชื่อจริง ' + noChairName + ' คณะ (จะเก็บ text ตำแหน่งไว้ใน chair_name ก่อน) ===');
}

/** ขั้นที่ 1b: วิเคราะห์เลขานุการ — log จำนวน unique (แยกเลขา/ผู้ช่วย) + รายชื่อซ้ำข้ามคณะ */
function analyzeSecretaryData() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var secretaries = {}, assistants = {};
  var countByName = {};
  groups.forEach(function (g) {
    g.secretaries.forEach(function (s) {
      var key = secretaryDedupeKey_(s.name, s.position, s.org);
      if (s.role === 'เลขานุการ') secretaries[key] = s; else assistants[key] = s;
      countByName[s.name] = (countByName[s.name] || 0) + 1;
    });
  });
  Logger.log('=== analyzeSecretaryData: เลขานุการ unique (name+position+org) ' + Object.keys(secretaries).length +
    ' คน, ผู้ช่วยเลขานุการ unique ' + Object.keys(assistants).length + ' คน ===');
  var dupNames = Object.keys(countByName).filter(function (n) { return countByName[n] > 1; });
  Logger.log('ชื่อที่ปรากฏมากกว่า 1 ครั้ง (ปกติ — คนเดียวดูแลหลายคณะ, ตรวจสอบเฉพาะถ้าสงสัยสะกดต่างกัน): ' + dupNames.join(', '));
}

/** ขั้นที่ 1c: วิเคราะห์ mapping คณะ<->เลขา — log จำนวนคณะที่ไม่มีเลขาในตารางนี้เลย */
function analyzeSecretaryMapping() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var noSecretary = groups.filter(function (g) { return !g.secretaries.some(function (s) { return s.role === 'เลขานุการ'; }); });
  Logger.log('=== analyzeSecretaryMapping: คณะทั้งหมด ' + groups.length + ', ไม่มีเลขานุการหลักระบุในตารางนี้เลย ' +
    noSecretary.length + ' คณะ: ' + noSecretary.map(function (g) { return committeeCode_(ss, g); }).join(', ') + ' ===');
}

/** ขั้นที่ 1d: สรุปรวมทุกด้าน (ตามรายการที่ผู้ใช้ขอ ข้อ 15) */
function analyzeCommitteeStructure() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var professions = {}, fields = {}, specialties = {};
  var unmapped = 0;
  groups.forEach(function (g) {
    professions[g.profession] = (professions[g.profession] || 0) + 1;
    if (g.field) fields[g.field] = (fields[g.field] || 0) + 1;
    if (g.specialty) specialties[g.specialty] = (specialties[g.specialty] || 0) + 1;
    if (!g.chair && !g.secretaries.length) unmapped++;
  });
  Logger.log('=== analyzeCommitteeStructure สรุปรวม ===');
  Logger.log('พบคณะทั้งหมด: ' + groups.length);
  Logger.log('วิชาชีพที่พบ: ' + Object.keys(professions).map(function (k) { return k + '(' + professions[k] + ')'; }).join(', '));
  Logger.log('ด้านที่พบ: ' + Object.keys(fields).join(', '));
  Logger.log('สาขาที่พบ: ' + Object.keys(specialties).join(', '));
  Logger.log('คณะที่ไม่มีทั้งประธานและเลขา (map ไม่ได้เลย): ' + unmapped);
  analyzeChairData();
  analyzeSecretaryData();
  analyzeSecretaryMapping();
}

/** ขั้นที่ 2: preview เต็มทุกคณะลงชีต CommitteeMigrationPreview — ไม่แตะ ChairMaster/SecretaryMaster/Map เลย */
function previewCommitteeMigration() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var existingSecIndex = buildExistingSecretaryIndex_(ss);
  var nextSecNum = Object.keys(existingSecIndex).length
    ? Math.max.apply(null, Object.values(existingSecIndex).map(function (id) { return Number(String(id).replace('SEC', '')) || 0; })) + 1
    : 1;
  var secAssigned = {}; // key -> provisional id เฉพาะรอบ preview นี้ (ไม่เขียนจริง)

  var previewSheet = ss.getSheetByName(COMMITTEE_PREVIEW_SHEET_NAME_);
  if (previewSheet) ss.deleteSheet(previewSheet);
  previewSheet = ss.insertSheet(COMMITTEE_PREVIEW_SHEET_NAME_);
  var previewHeaders = ['committee_code', 'profession', 'field', 'specialty', 'team_no', 'chair_name', 'chair_org',
    'secretaries (role:name)', 'status'];
  previewSheet.appendRow(previewHeaders);
  previewSheet.getRange(1, 1, 1, 9).setFontWeight('bold');

  groups.forEach(function (g) {
    var code = committeeCode_(ss, g);
    var secLines = g.secretaries.map(function (s) {
      var key = secretaryDedupeKey_(s.name, s.position, s.org);
      var id = existingSecIndex[key] || secAssigned[key];
      if (!id) { id = 'SEC' + String(nextSecNum).padStart(3, '0'); secAssigned[key] = id; nextSecNum++; }
      return s.role + ':' + s.name + '(' + id + ')';
    }).join(' | ');
    var status = g.chair ? 'พร้อม import' : 'ไม่มีประธาน — ตรวจสอบก่อน';
    previewSheet.appendRow([code, g.profession, g.field, g.specialty, g.teamNo,
      g.chair ? g.chair.name : '(ไม่พบ)', g.chair ? g.chair.org : '', secLines, status]);
    writeTeamNoCell_(previewSheet, previewHeaders, previewSheet.getLastRow(), g.teamNo);
  });
  previewSheet.setFrozenRows(1);
  Logger.log('=== previewCommitteeMigration เสร็จ — ดูผลที่ชีต "' + COMMITTEE_PREVIEW_SHEET_NAME_ + '" (' + groups.length + ' คณะ) ===');
}

/** ขั้นที่ 3a (รันเองเท่านั้น): import ChairMaster จริง — 1 แถว = 1 คณะ, กัน committee_code ซ้ำ (idempotent) */
function migrateChairMaster() {
  var ss = getSpreadsheet_();
  ensureSheet_(ss, SHEET.CHAIR_MASTER, SHEET_HEADERS[SHEET.CHAIR_MASTER]);
  var sheet = ss.getSheetByName(SHEET.CHAIR_MASTER);
  var existingCodes = {};
  readSheetAsObjects_(sheet).forEach(function (row) { existingCodes[row.committee_code] = true; });

  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var nowTs = now_();
  var added = 0, skipped = 0;
  groups.forEach(function (g) {
    var code = committeeCode_(ss, g);
    if (existingCodes[code]) { skipped++; return; }
    appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.CHAIR_MASTER], {
      chair_id: 'CHAIR' + String(skipped + added + 1).padStart(3, '0'), committee_code: code,
      profession: g.profession, field: g.field, specialty: g.specialty, team_no: g.teamNo,
      chair_name: g.chair ? g.chair.name : '', chair_position: g.chair ? g.chair.position : '',
      organization: g.chair ? g.chair.org : '', province: '', active: true, start_date: nowTs, end_date: '', note: '',
    });
    writeTeamNoCell_(sheet, SHEET_HEADERS[SHEET.CHAIR_MASTER], sheet.getLastRow(), g.teamNo);
    added++;
  });
  Logger.log('=== migrateChairMaster เสร็จ — เพิ่มใหม่ ' + added + ' คณะ, ข้าม (มีอยู่แล้ว) ' + skipped + ' คณะ ===');
}

/** ขั้นที่ 3b (รันเองเท่านั้น): import SecretaryMaster จริง — dedupe ด้วย name+position+organization (idempotent) */
function migrateSecretaryMaster() {
  var ss = getSpreadsheet_();
  ensureSheet_(ss, SHEET.SECRETARY_MASTER, SHEET_HEADERS[SHEET.SECRETARY_MASTER]);
  var sheet = ss.getSheetByName(SHEET.SECRETARY_MASTER);
  var existingIndex = buildExistingSecretaryIndex_(ss);
  var nextNum = Object.keys(existingIndex).length
    ? Math.max.apply(null, Object.values(existingIndex).map(function (id) { return Number(String(id).replace('SEC', '')) || 0; })) + 1
    : 1;

  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var added = 0;
  var seenThisRun = {};
  groups.forEach(function (g) {
    g.secretaries.forEach(function (s) {
      var key = secretaryDedupeKey_(s.name, s.position, s.org);
      if (existingIndex[key] || seenThisRun[key]) return;
      var id = 'SEC' + String(nextNum).padStart(3, '0');
      appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.SECRETARY_MASTER], {
        secretary_id: id, name: s.name, position: s.position, organization: s.org, province: '',
        email: '', phone: '', active: true, note: '',
      });
      seenThisRun[key] = id;
      nextNum++;
      added++;
    });
  });
  Logger.log('=== migrateSecretaryMaster เสร็จ — เพิ่มใหม่ ' + added + ' คน (dedupe ด้วยชื่อ+ตำแหน่ง+หน่วยงาน) ===');
}

/** ขั้นที่ 3c (รันเองเท่านั้น หลัง migrateSecretaryMaster() แล้ว): import CommitteeSecretaryMap จริง (idempotent) */
function migrateCommitteeSecretaryMap() {
  var ss = getSpreadsheet_();
  ensureSheet_(ss, SHEET.COMMITTEE_SECRETARY_MAP, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP]);
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_SECRETARY_MAP);
  var secIndex = buildExistingSecretaryIndex_(ss);
  var existingPairs = {};
  readSheetAsObjects_(sheet).forEach(function (row) { existingPairs[row.committee_code + '||' + row.secretary_id + '||' + row.role] = true; });

  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var added = 0, skippedNoSecretaryId = 0, skippedExisting = 0;
  var mapNum = readSheetAsObjects_(sheet).length + 1;
  groups.forEach(function (g) {
    var code = committeeCode_(ss, g);
    var seq = 1;
    g.secretaries.forEach(function (s) {
      var secKey = secretaryDedupeKey_(s.name, s.position, s.org);
      var secretaryId = secIndex[secKey];
      if (!secretaryId) { skippedNoSecretaryId++; return; } // ต้องรัน migrateSecretaryMaster() ก่อนเสมอ
      var pairKey = code + '||' + secretaryId + '||' + s.role;
      if (existingPairs[pairKey]) { skippedExisting++; return; }
      appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP], {
        map_id: 'MAP' + String(mapNum).padStart(3, '0'), committee_code: code, profession: g.profession,
        field: g.field, specialty: g.specialty, team_no: g.teamNo, secretary_id: secretaryId,
        role: s.role, sequence: seq, active: true, note: '',
      });
      writeTeamNoCell_(sheet, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP], sheet.getLastRow(), g.teamNo);
      existingPairs[pairKey] = true;
      mapNum++; seq++; added++;
    });
  });
  Logger.log('=== migrateCommitteeSecretaryMap เสร็จ — เพิ่มใหม่ ' + added + ' mapping, ข้าม (มีอยู่แล้ว) ' + skippedExisting +
    ', ข้าม (ยังไม่มี secretary_id — รัน migrateSecretaryMaster() ก่อน) ' + skippedNoSecretaryId + ' ===');
}

/**
 * ขั้นที่ 3d (รันเองเท่านั้น, Group C 2026-11-16 — ขยายผู้รับผิดชอบเป็น 4 บทบาท): import CommitteeMemberMap จริง
 * (idempotent) — "กรรมการ" (บทบาท ROLE='กรรมการ' ในชีต CommitteeImport, current.members ใน buildCommitteeGroups_)
 * ไม่เคยถูกเขียนลงชีตไหนมาก่อนเลยจนรอบนี้ (parse ไว้เฉยๆ ตาม docstring เดิมของไฟล์) ข้อมูลต้นฉบับมีแค่ชื่อ ไม่มี
 * ตำแหน่ง/หน่วยงานเหมือนเลขา จึงกัน duplicate ด้วย committee_code+member_name+ลำดับที่ปรากฏ (sequence) ตรงๆ ไม่มี
 * secretary_id แยกคนให้ dedupe ข้ามคณะแบบเลขา (ชื่อซ้ำกันข้ามคณะได้ ถือเป็นคนละแถว ไม่ merge)
 */
function migrateCommitteeMemberMap() {
  var ss = getSpreadsheet_();
  ensureSheet_(ss, SHEET.COMMITTEE_MEMBER_MAP, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER_MAP]);
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER_MAP);
  var existingPairs = {};
  readSheetAsObjects_(sheet).forEach(function (row) {
    existingPairs[row.committee_code + '||' + row.member_name + '||' + row.sequence] = true;
  });

  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var added = 0, skippedExisting = 0;
  var mapNum = readSheetAsObjects_(sheet).length + 1;
  groups.forEach(function (g) {
    var code = committeeCode_(ss, g);
    g.members.forEach(function (memberName, idx) {
      var seq = idx + 1;
      var pairKey = code + '||' + memberName + '||' + seq;
      if (existingPairs[pairKey]) { skippedExisting++; return; }
      appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER_MAP], {
        map_id: 'MEM' + String(mapNum).padStart(3, '0'), committee_code: code, profession: g.profession,
        field: g.field, specialty: g.specialty, team_no: g.teamNo, member_name: memberName,
        sequence: seq, active: true, note: '',
      });
      writeTeamNoCell_(sheet, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER_MAP], sheet.getLastRow(), g.teamNo);
      existingPairs[pairKey] = true;
      mapNum++; added++;
    });
  });
  Logger.log('=== migrateCommitteeMemberMap เสร็จ — เพิ่มใหม่ ' + added + ' แถวกรรมการ, ข้าม (มีอยู่แล้ว) ' + skippedExisting + ' ===');
}

/** รายชื่อ "กรรมการ" ของคณะกรรมการ 1 คณะ ด้วย committee_code เรียงตาม sequence เดิมจากต้นฉบับ (Group C
 *  2026-11-16) คืน array ว่าง [] ถ้า committee_code ว่าง/ไม่พบแถวจริง (งานเก่า/ยังไม่รัน migrateCommitteeMemberMap()/
 *  คณะนั้นไม่มีกรรมการระบุในต้นฉบับ) — ผู้เรียกแสดง "ยังไม่ได้กำหนด" เอง ไม่ใส่ placeholder ไว้ในนี้ */
function findCommitteeMembersByCode_(ss, committeeCode) {
  if (!committeeCode) return [];
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER_MAP);
  if (!sheet) return [];
  return readSheetAsObjects_(sheet)
    .filter(function (r) { return r.active && r.committee_code === committeeCode; })
    .sort(function (a, b) { return Number(a.sequence || 0) - Number(b.sequence || 0); })
    .map(function (r) { return r.member_name; });
}

/** เลขานุการ/ผู้ช่วยเลขานุการตามคณะกรรมการ กรองด้วย role จริง (Group C 2026-11-16 — ดึง source of truth เดิม
 *  CommitteeSecretaryMap+SecretaryMaster มาใช้ซ้ำ ไม่สร้าง mapping ใหม่) role ต้องเป็น 'เลขานุการ' หรือ
 *  'ผู้ช่วยเลขานุการ' เท่านั้น ตรรกะเดียวกับ buildSecretaryLookupForRegisterForm_ เดิม (เลือก sequence น้อยสุดถ้า
 *  ซ้ำ) แยกฟังก์ชันใหม่เพื่อไม่แก้ behavior ของ buildSecretaryLookupForRegisterForm_ เดิมที่มีผู้เรียกอยู่แล้ว */
function buildCommitteeSecretaryLookupByRole_(ss, role) {
  var mapSheet = ss.getSheetByName(SHEET.COMMITTEE_SECRETARY_MAP);
  var secSheet = ss.getSheetByName(SHEET.SECRETARY_MASTER);
  if (!mapSheet || !secSheet) return {};

  var secretariesById = {};
  readSheetAsObjects_(secSheet).forEach(function (r) { if (r.active) secretariesById[r.secretary_id] = r; });

  var bestByCommittee = {};
  readSheetAsObjects_(mapSheet).forEach(function (r) {
    if (!r.active || r.role !== role) return;
    var sec = secretariesById[r.secretary_id];
    if (!sec) return;
    var current = bestByCommittee[r.committee_code];
    if (!current || Number(r.sequence || 0) < Number(current.sequence || 0)) {
      bestByCommittee[r.committee_code] = { name: sec.name, org: sec.organization, sequence: r.sequence };
    }
  });
  return bestByCommittee;
}

/**
 * เชื่อมโยง Registration กับคณะกรรมการจริง (2026-09-21) — จัดกลุ่ม ChairMaster (active) ตาม profession แล้ว
 * ตัดสินโหมดการจับคู่ตามข้อมูลจริงที่มี (ห้ามเดา ยืนยันจากการสแกน 1อวช140969.xlsx ทั้ง 15 วิชาชีพแล้ว):
 *   - 'single'   : วิชาชีพนี้มีคณะเดียว ไม่ต้องมีสาขาก็จับคู่ได้ทันที (10 วิชาชีพ เช่น เภสัชกร/นักเทคนิคการแพทย์)
 *   - 'specialty': ทุกคณะของวิชาชีพนี้มี specialty หรือ field ระบุครบ (ไม่ซ้ำกัน) จับคู่ด้วยค่า "ด้าน/สาขา" ที่
 *                  เลือกตอนลงทะเบียนได้ตรง (นายแพทย์ 17 คณะ จับด้วย specialty, ทันตแพทย์ 2 คณะ จับด้วย field)
 *   - 'manual'   : มีหลายคณะแต่ไม่มีข้อความแยกในข้อมูลต้นฉบับเลย (พยาบาลวิชาชีพ 7 คณะ/นักวิชาการสาธารณสุข 2 คณะ)
 *                  — ผู้ใช้ยืนยันแล้วว่าห้าม auto-suggest กรณีนี้ ต้องให้เจ้าหน้าที่เลือกเองเสมอ
 * คืนค่าเป็น map { [profession]: { mode, committees: [{committee_code, chair_name, chair_org, key}] } }
 * ใช้ทั้งฝั่ง embed JSON ให้ client JS (renderRegisterFormBody_) และฝั่ง validate จริงที่ registerNewWork_
 * (resolveCommitteeForRegistration_ ด้านล่าง) — จุดเดียว ไม่มี logic ซ้ำสองที่ให้ drift กัน
 */
function buildCommitteeLookupForRegisterForm_(ss) {
  // 2026-11-18 รอบ 2 — เพิ่ม roster เต็มทุก role_code (เดิมมีแค่ประธาน 1 คน/คณะ ไม่พอตามสเปคฟอร์มลงทะเบียนใหม่ที่
  // ต้องแสดงกรรมการ/ผู้ช่วยเลขานุการครบทุกคน) อ่าน CommitteeSet/CommitteeAssignment/CommitteeMember ตรงๆ เท่านั้น
  // (ห้าม ChairMaster/CommitteeRoster เป็น source หลักของ flow ลงทะเบียนใหม่ — ตามสเปคข้อ 4) ยกเลิกฟิลด์
  // chair_name/chair_org เดิม (grep แล้วไม่มีผู้เรียกอื่นใช้นอกจาก renderRegisterFormBody_/REG_RESPONSIBLE_SCRIPT_
  // ที่กำลังแก้พร้อมกันรอบนี้) แทนด้วย roster: {ROLE_CODE: [{name,title,org}, ...]} ครบทุก role_code เสมอแม้ไม่มี
  // ใครเลย (array ว่าง) ให้ผู้เรียกฝั่ง client ตัดสินใจแสดงผล "ยังไม่ได้กำหนด" เอง — ไม่ใช้ find()/[0] คัดคนเดียว
  var positions = getActiveMasterRows_(ss, SHEET.MASTER_POSITIONS);
  var positionNameByCode = {}; positions.forEach(function (p) { positionNameByCode[p.position_code] = p.position_name; });
  var specialties = getActiveMasterRows_(ss, SHEET.MASTER_SPECIALTIES);
  var specialtyNameByCode = {}; specialties.forEach(function (s) { specialtyNameByCode[s.specialty_code] = s.specialty_name; });

  var setSheet = ss.getSheetByName(SHEET.COMMITTEE_SET);
  var sets = setSheet ? readSheetAsObjects_(setSheet).filter(function (s) { return s.active; }) : [];

  var memberSheet = ss.getSheetByName(SHEET.COMMITTEE_MEMBER);
  var membersById = {};
  if (memberSheet) readSheetAsObjects_(memberSheet).forEach(function (m) { membersById[m.member_id] = m; });

  var assignmentSheet = ss.getSheetByName(SHEET.COMMITTEE_ASSIGNMENT);
  var assignmentsBySetId = {};
  if (assignmentSheet) {
    readSheetAsObjects_(assignmentSheet).filter(function (a) { return a.active; })
      .sort(function (a, b) { return Number(a.sort_order || 0) - Number(b.sort_order || 0); })
      .forEach(function (a) { (assignmentsBySetId[a.committee_set_id] = assignmentsBySetId[a.committee_set_id] || []).push(a); });
  }

  function rosterForSet(setId) {
    var roster = { CHAIRMAN: [], MEMBER: [], SECRETARY: [], ASSISTANT_SECRETARY: [] };
    (assignmentsBySetId[setId] || []).forEach(function (a) {
      var member = membersById[a.member_id];
      if (!member || !roster[a.role_code]) return;
      roster[a.role_code].push({ name: committeeMemberFullName_(member), title: member.job_title || '', org: member.organization || '' });
    });
    return roster;
  }

  var byProfession = {};
  sets.forEach(function (s) {
    var professionName = positionNameByCode[s.position_id] || s.position_id;
    (byProfession[professionName] = byProfession[professionName] || []).push(s);
  });

  var lookup = {};
  Object.keys(byProfession).forEach(function (profession) {
    var committees = byProfession[profession].map(function (s) {
      // fallback s.specialty_id ตรงๆ ถ้ายังไม่เจอใน MasterSpecialties (เช่น migrate มาจากข้อความเดิมที่ยังไม่มี
      // code จริง) เหมือน resolveSpecialtyIdFromLegacyText_ ฝั่งเขียน (CommitteeSetAdmin.gs) — สมมาตรกัน
      return {
        committee_code: s.position_id + '-' + s.team_code,
        committee_set_id: s.committee_set_id,
        key: specialtyNameByCode[s.specialty_id] || s.specialty_id || '',
        roster: rosterForSet(s.committee_set_id),
      };
    });
    var mode = committees.length === 1 ? 'single'
      : (committees.every(function (c) { return c.key; }) ? 'specialty' : 'manual');
    lookup[profession] = { mode: mode, committees: committees };
  });
  return lookup;
}

/**
 * จับคู่คณะกรรมการที่รับผิดชอบสำหรับ 1 การลงทะเบียน (ตำแหน่ง+ด้าน/สาขาที่เลือก) — เรียกจาก registerNewWork_
 * เสมอเพื่อ validate/คำนวณ committee_code จริง ไม่เชื่อค่าจาก client อย่างเดียว (เหมือนที่ validate position/
 * specialty อยู่แล้ว) คืน { mode:'single'|'specialty'|'manual'|'none', committee?:{...}, committees?:[...] }
 */
function resolveCommitteeForRegistration_(ss, positionName, specialtyName) {
  var entry = buildCommitteeLookupForRegisterForm_(ss)[positionName];
  if (!entry || !entry.committees.length) return { mode: 'none', committees: [] };
  if (entry.mode === 'single') return { mode: 'single', committee: entry.committees[0] };
  if (entry.mode === 'specialty') {
    var match = entry.committees.filter(function (c) { return c.key === specialtyName; })[0];
    // ไม่พบตรงเป๊ะ (เช่น MasterSpecialties/ChairMaster เพี้ยนไม่ตรงกัน) — กันพลาดด้วยการให้เลือกเองแทนเดา
    return match ? { mode: 'specialty', committee: match } : { mode: 'manual', committees: entry.committees };
  }
  return { mode: 'manual', committees: entry.committees };
}

/**
 * เลขาตามคณะกรรมการ (2026-11-02 ตาม requirement ล่าสุด — แสดงประธาน+เลขาฝั่งซ้ายฟอร์มลงทะเบียนทันทีตอนเลือก
 * ตำแหน่ง) source of truth: CommitteeSecretaryMap + SecretaryMaster (import ไว้แล้วตั้งแต่
 * migrateSecretaryMaster()/migrateCommitteeSecretaryMap() รอบก่อนหน้า แต่ยังไม่เคยมีจุดไหนใน UI จริงอ่านมาใช้
 * จนรอบนี้ — ไม่สร้าง mapping ใหม่ซ้ำ, reuse ชีตเดิม) คืน { [committee_code]: {name, org} } เอาเฉพาะ role
 * "เลขานุการ" ตัวจริง (ไม่รวม "ผู้ช่วยเลขานุการ" — ป้าย "เลขา" ในฟอร์มหมายถึงเลขาหลักเท่านั้น ไม่เดาเอาผู้ช่วยมา
 * แทนถ้าไม่มีตัวจริง) ถ้าคณะเดียวกันมีมากกว่า 1 แถว role เลขานุการ (ข้อมูลเพี้ยน) เลือก sequence น้อยที่สุด
 * คณะที่ไม่มีแถวเลขานุการเลย = ไม่มี key นี้ใน object (ให้ผู้เรียกแสดง "ยังไม่ได้กำหนด" เอง ไม่ใส่ null ไว้ตรงๆ)
 */
function buildSecretaryLookupForRegisterForm_(ss) {
  // 2026-11-16 (Group C) — เปลี่ยนมา reuse buildCommitteeSecretaryLookupByRole_ ตรงๆ (logic เดิมทุกประการ แค่
  // ย้ายมาไว้จุดเดียวให้ assistantSecretary reuse ได้ด้วย ไม่ก๊อปโค้ดซ้ำ) shape ผลลัพธ์เดิมเป๊ะ {name, org}
  var bestByCommittee = buildCommitteeSecretaryLookupByRole_(ss, 'เลขานุการ');
  var lookup = {};
  Object.keys(bestByCommittee).forEach(function (code) {
    lookup[code] = { name: bestByCommittee[code].name, org: bestByCommittee[code].org };
  });
  return lookup;
}

/**
 * ประธาน+เลขาของคณะกรรมการ 1 คณะ ด้วย committee_code (2026-11-03 — หน้า Staff "Workflow เดียว" ใหม่ ส่วน A
 * "ข้อมูลผลงาน" ต้องโชว์ประธาน/เลขาของงานนี้) reuse source of truth เดิมทั้งคู่ (ChairMaster ตรงๆ +
 * buildSecretaryLookupForRegisterForm_ เดิมที่ index ด้วย committee_code อยู่แล้ว) ไม่สร้าง mapping ใหม่ซ้ำ —
 * ต่างจาก buildCommitteeLookupForRegisterForm_ ที่ index ตาม profession (ใช้ตอนลงทะเบียน ยังไม่รู้ committee_code
 * จริง) ที่นี่รู้ committee_code ของงานที่บันทึกไว้แล้วตรงๆ จึงค้นตรงด้วยคอลัมน์นี้ได้เลย คืนค่าว่าง '' ทั้งคู่
 * ถ้า committee_code ว่าง/ไม่พบแถวจริง (งานเก่า/ตำแหน่งที่ยังไม่มีคณะกรรมการในระบบ) ไม่เดา
 */
function findChairAndSecretaryByCommitteeCode_(ss, committeeCode) {
  if (!committeeCode) return { chairName: '', secretaryName: '', memberNames: [], assistantSecretaryName: '' };
  var chairSheet = ss.getSheetByName(SHEET.CHAIR_MASTER);
  var chairRow = chairSheet ? readSheetAsObjects_(chairSheet).filter(function (r) {
    return r.active && r.committee_code === committeeCode;
  })[0] : null;
  var secretaryEntry = buildSecretaryLookupForRegisterForm_(ss)[committeeCode];
  // 2026-11-16 (Group C) — เพิ่ม memberNames (กรรมการหลายคน, CommitteeMemberMap) + assistantSecretaryName
  // (ผู้ช่วยเลขานุการ, CommitteeSecretaryMap role='ผู้ช่วยเลขานุการ' — ข้อมูล migrate ไว้แล้วตั้งแต่
  // migrateCommitteeSecretaryMap() เดิม แค่ยังไม่เคยอ่านฝั่งนี้) ต่อจาก chairName/secretaryName เดิม ไม่แก้ชื่อ/
  // ความหมาย field เดิมทั้งคู่ — ผู้เรียกเดิม (renderWorkDetailBody_/REG_RESPONSIBLE_SCRIPT_) ไม่กระทบ
  var assistantEntry = buildCommitteeSecretaryLookupByRole_(ss, 'ผู้ช่วยเลขานุการ')[committeeCode];
  return {
    chairName: chairRow ? (chairRow.chair_name || '') : '',
    secretaryName: secretaryEntry ? secretaryEntry.name : '',
    memberNames: findCommitteeMembersByCode_(ss, committeeCode),
    assistantSecretaryName: assistantEntry ? assistantEntry.name : '',
  };
}

/**
 * ===== นำเข้าเลขา/ผู้ช่วยเลขาจากไฟล์ใหม่ 1อวช121069.xlsx (2026-11-16, Dry Run เท่านั้น) =====
 * ชีต "SecretaryImport2069" (คัดลอกจากแท็บ "เลขา") และ "SecretaryVerify2069" (คัดลอกจากแท็บ "เลขา2" — ใช้ตรวจ
 * สอบเสริมเท่านั้น ไม่ใช่แหล่งหลัก) ยืนยันจากไฟล์จริงแล้วว่าใช้ "เลขเรียงวิชาชีพ" คนละชุดกับ PROFESSION_BY_NUMBER_/
 * ชีตกรรมการ — ต้อง join ด้วยชื่อวิชาชีพ (ข้อความ) เท่านั้น ไม่ใช้เลขนำหน้า แยก 3 รูปแบบย่อยตามที่พบจริง:
 *   - 'single'   : วิชาชีพคณะเดียว ไม่มีหัวข้อย่อย ("13. นักรังสีการแพทย์...") → จับคู่ด้วยชื่อวิชาชีพตรงๆ
 *   - 'ordinal'  : "คณะที่ ๑/๒/..." (เลขไทย, ไม่มีข้อความสาขา — พยาบาลวิชาชีพ 7 คณะ) → จับคู่ด้วยลำดับที่ปรากฏ
 *   - 'specialty': "๑./๒./... สาขา..." (นายแพทย์) → จับคู่ด้วยข้อความ specialty ตรงกับที่ parseFieldSpecialtyText_
 *                  แยกไว้แล้วใน group.specialty
 * ยืนยันจากไฟล์จริงแล้วว่า 11 วิชาชีพไม่มีข้อมูลเลขาในชีต "เลขา" เลย (หัวข้อวิชาชีพไม่มีแถวสมาชิกตามมา) และ
 * "เลขา2" เติมช่องว่างเดียวกันนี้ด้วยคนเดิมซ้ำกันทุกวิชาชีพที่ไม่เกี่ยวข้องกัน (placeholder ไม่ใช่ข้อมูลจริง —
 * ผู้ใช้ยืนยันแล้วว่าไม่นำเข้า) ตรวจจับ placeholder แบบ generic (คนเดิมซ้ำ >=3 วิชาชีพ) ไม่ hardcode ชื่อคน
 * ลำดับงาน: analyzeSecretaryImport2069() (อ่านอย่างเดียว, Logger.log รายงานครบ, ไม่เขียนอะไรเลย) -> ผู้ใช้ตรวจ
 * conflict/unmatched เอง -> (ขั้นต่อไปที่ยังไม่เขียนรอบนี้) migrate จริงหลังผู้ใช้ยืนยัน
 */
var SECRETARY_IMPORT_SHEET_NAME_ = 'SecretaryImport2069';
var SECRETARY_VERIFY_SHEET_NAME_ = 'SecretaryVerify2069';

/** แปลงเลขไทย (๐-๙) เป็นเลขอารบิกในสตริง — ใช้กับ "คณะที่ ๑"/"๑. ชื่อ" ที่ชีตเลขาใช้เลขไทยล้วน */
function thaiDigitsToArabic_(s) {
  var map = { '๐': '0', '๑': '1', '๒': '2', '๓': '3', '๔': '4', '๕': '5', '๖': '6', '๗': '7', '๘': '8', '๙': '9' };
  return String(s || '').replace(/[๐-๙]/g, function (ch) { return map[ch]; });
}

/** ปรับชื่อวิชาชีพจากหัวข้อ "N. ชื่อวิชาชีพชำนาญการพิเศษ (X คณะ)" ให้เหลือแค่ชื่อวิชาชีพล้วน เทียบกับ
 *  group.profession (จาก PROFESSION_BY_NUMBER_) ได้ตรงๆ — ตัดเลขนำหน้า/วงเล็บท้าย/คำว่า "ชำนาญการพิเศษ" ทิ้ง */
function normalizeProfessionNameForJoin_(text) {
  var t = String(text || '').trim();
  t = t.replace(/^\d+\.\s*/, '');
  t = t.replace(/\s*\([^)]*\)\s*$/, '');
  t = t.replace(/ชำนาญการพิเศษ\s*$/, '').trim();
  return t;
}

/** parse ชีต SecretaryImport2069 (เลขา) ทั้งชีตเป็น array ของ "หน่วยจับคู่" 1 หน่วย = เลขาของ 1 คณะ/1 สาขา/
 *  1 วิชาชีพคณะเดียว — ไม่รวม header ที่ไม่มีแถวสมาชิกตามมา (วิชาชีพที่ไม่มีข้อมูลเลขาเลยในไฟล์จริง) */
function parseSecretaryImportGroups_(rows) {
  var entries = [];
  var currentProfessionRaw = null, currentProfessionNorm = null;
  var currentSub = null;
  var singleModeEntry = null;

  function flushSub() { if (currentSub && currentSub.secretaries.length) entries.push(currentSub); currentSub = null; }
  function flushSingle() { if (singleModeEntry && singleModeEntry.secretaries.length) entries.push(singleModeEntry); singleModeEntry = null; }

  rows.forEach(function (r) {
    var a = String(r[0] || '').trim();
    var professionHeaderMatch = a.match(/^(\d+)\.\s*(.+)$/);
    var committeeThaiMatch = a.match(/^คณะที่\s*([๐-๙]+)/);
    var specialtyThaiMatch = a.match(/^[๐-๙]+\.\s*สาขา(.+)$/);

    if (professionHeaderMatch) {
      flushSub(); flushSingle();
      currentProfessionRaw = a;
      currentProfessionNorm = normalizeProfessionNameForJoin_(a);
      singleModeEntry = {
        professionRaw: currentProfessionRaw, professionNorm: currentProfessionNorm,
        teamKind: 'single', ordinal: null, specialtyText: null, secretaries: [],
      };
      return;
    }
    if (committeeThaiMatch) {
      flushSub();
      currentSub = {
        professionRaw: currentProfessionRaw, professionNorm: currentProfessionNorm,
        teamKind: 'ordinal', ordinal: Number(thaiDigitsToArabic_(committeeThaiMatch[1])), specialtyText: null, secretaries: [],
      };
      // ห้าม return ตรงนี้ — ยืนยันจากข้อมูลจริงแล้วว่าแถว "คณะที่ N" มีสมาชิกคนแรกอยู่ในคอลัมน์ B-E ของแถว
      // เดียวกันเสมอ (ไม่ใช่แถวถัดไป) ต่างจากแถว "N. สาขา..." (specialtyThaiMatch) ที่ไม่มีข้อมูลสมาชิกในแถว
      // ตัวเอง — return ตรงนี้ (โค้ดเดิม) ทำให้เสียสมาชิกคนแรกไปทุกคณะแบบ "คณะที่" (บั๊กจริง พบจาก dry run จริง)
    } else if (specialtyThaiMatch) {
      flushSub();
      currentSub = {
        professionRaw: currentProfessionRaw, professionNorm: currentProfessionNorm,
        teamKind: 'specialty', ordinal: null, specialtyText: specialtyThaiMatch[1].trim(), secretaries: [],
      };
      return;
    }

    var nameRaw = String(r[1] || '').trim();
    var role = String(r[4] || '').trim();
    if (!nameRaw || (role !== 'เลขานุการ' && role !== 'ผู้ช่วยเลขานุการ')) return;
    // รองรับรูปแบบนำหน้าที่พบจริงทั้ง 3 แบบไม่สม่ำเสมอกัน: "๑. ชื่อ" (จุด), "๑.๑ ชื่อ" (จุดคู่ไม่มีจุดท้าย),
    // "๑ ชื่อ" (เว้นวรรคอย่างเดียว ไม่มีจุดเลย) — จุดท้ายจึงต้องเป็น optional ไม่ใช่บังคับ (ของเดิมพลาด กรณีที่ 3
    // ไม่ตัดคำนำหน้าออกเลย ทำให้ชื่อไม่ตรงกับชีตกรรมการ กลายเป็น "ขัดแย้ง" ปลอม)
    var nameMatch = nameRaw.match(/^[๐-๙]+(?:\.[๐-๙]+)?\.?\s+(.+)$/);
    var cleanName = nameMatch ? nameMatch[1].trim() : nameRaw;
    var secObj = { name: cleanName, position: String(r[2] || '').trim(), org: String(r[3] || '').trim(), role: role };

    if (currentSub) currentSub.secretaries.push(secObj);
    else if (singleModeEntry) singleModeEntry.secretaries.push(secObj);
  });
  flushSub(); flushSingle();
  return entries;
}

/** parse ชีต SecretaryVerify2069 (เลขา2) แบบเรียบง่าย — 1 แถวต่อ 1 คน ไม่สนใจ role (ชีตนี้ไม่มีคอลัมน์ role
 *  จริง ใช้เป็น cross-check รายชื่อเท่านั้น ไม่ใช่แหล่งหลัก) */
function parseSecretaryVerifyEntries_(rows) {
  var entries = [];
  var currentProfessionRaw = null, currentProfessionNorm = null;
  rows.forEach(function (r) {
    var a = String(r[0] || '').trim();
    var profMatch = a.match(/^(\d+)\.\s*(.+)$/);
    var name = String(r[1] || '').trim();
    if (!name) {
      if (profMatch) { currentProfessionRaw = a; currentProfessionNorm = normalizeProfessionNameForJoin_(a); }
      return;
    }
    entries.push({
      professionRaw: currentProfessionRaw, professionNorm: currentProfessionNorm, label: a,
      name: name, position: String(r[2] || '').trim(), org: String(r[3] || '').trim(),
    });
  });
  return entries;
}

/** ตัด entry ที่เป็น placeholder ออก — ตรวจแบบ generic ด้วยคนเดิม (ชื่อ+ตำแหน่ง+หน่วยงานตรงกันเป๊ะ) ปรากฏซ้ำ
 *  ข้ามวิชาชีพที่ไม่เกี่ยวข้องกัน >=3 ครั้ง (ยืนยันจากไฟล์จริงแล้วว่าเกิดขึ้นจริงใน SecretaryVerify2069 — ไม่ใช่
 *  การเดา และไม่ hardcode ชื่อคนใดคนหนึ่งไว้ตรงๆ เผื่อไฟล์รอบหน้าเปลี่ยนคน) */
function filterOutPlaceholderDuplicates_(entries) {
  var countByPerson = {};
  entries.forEach(function (e) {
    var key = [e.name, e.position, e.org].join('||');
    countByPerson[key] = (countByPerson[key] || 0) + 1;
  });
  var kept = [], excluded = [];
  entries.forEach(function (e) {
    var key = [e.name, e.position, e.org].join('||');
    if (countByPerson[key] >= 3) excluded.push(e); else kept.push(e);
  });
  return { kept: kept, excluded: excluded };
}

/** แตกป้ายสาขารวม (เช่น "อายุรกรรม  จักษุวิทยา  เวชกรรมฟื้นฟู  และเวชกรรมทั่วไป" ที่ 1 แถวเลขาครอบคลุมหลาย
 *  ทีมในชีตกรรมการ — ยืนยันจากไฟล์จริงแล้วว่ามี 3 แถวแบบนี้) เป็น token สาขาเดี่ยวๆ ไว้เทียบ "ตรงเป๊ะ" กับ
 *  g.specialty แต่ละทีม (ไม่ใช่ substring contains ตรงๆ ที่เสี่ยงจับผิด เช่น "ศัลยกรรม" ไปแมตช์ในคำว่า
 *  "ศัลยกรรมออร์โธปิดิกส์" โดยไม่ตั้งใจ) ตัดคำว่า "สาขา" ที่แทรกซ้ำกลางป้าย (เช่น "...และสาขาสูติ-นรีเวชกรรม") ทิ้ง */
function specialtyLabelTokens_(text) {
  return String(text || '')
    .split(/\s+|และ/)
    .map(function (t) { return t.replace(/สาขา/g, '').trim(); })
    .filter(Boolean);
}

/**
 * จับคู่เลขา/ผู้ช่วยเลขาจาก SecretaryImport2069 เข้ากับคณะกรรมการจริง (จาก buildCommitteeGroups_ บนชีต
 * CommitteeImport ปัจจุบัน) — คืนรายงาน 4 กลุ่ม ไม่เขียนอะไรเลย:
 *   matched                : จับคู่ได้ตรงกับที่ฝังอยู่ในชีตกรรมการ (หรือไม่มีข้อมูลฝังให้เทียบ) — ไม่มีขัดแย้ง
 *   conflicts               : จับคู่ได้ แต่ชื่อ/บทบาทต่างจากที่ฝังอยู่ในชีตกรรมการ (ต้องให้ผู้ใช้ตรวจเอง — ห้ามเดา
 *                             ว่าแหล่งไหนถูก ตามกติกาที่ผู้ใช้กำหนดไว้)
 *   unmatchedCommitteeGroups: คณะที่หาเลขาคู่กันไม่เจอเลยใน SecretaryImport2069 (จะ fallback "ยังไม่ได้กำหนด")
 *   unmatchedSecretaryEntries: แถวเลขาใน SecretaryImport2069 ที่หาคณะคู่กันไม่เจอเลย (ข้อมูลเกิน/ชื่อวิชาชีพเพี้ยน)
 */
function joinSecretaryImportToCommitteeGroups_(ss, groups, secretaryEntries) {
  var result = { matched: [], conflicts: [], unmatchedCommitteeGroups: [], unmatchedSecretaryEntries: [] };
  var groupsByProfession = {};
  groups.forEach(function (g) { (groupsByProfession[g.profession] = groupsByProfession[g.profession] || []).push(g); });

  var entriesByProfession = {};
  secretaryEntries.forEach(function (e) { (entriesByProfession[e.professionNorm] = entriesByProfession[e.professionNorm] || []).push(e); });

  var usedEntries = {};
  groups.forEach(function (g) {
    var code = committeeCode_(ss, g);
    var profGroups = groupsByProfession[g.profession] || [];
    var candidateEntries = entriesByProfession[g.profession] || [];

    if (!candidateEntries.length) {
      result.unmatchedCommitteeGroups.push({ committee_code: code, profession: g.profession, reason: 'ไม่มีข้อมูลเลขาใน SecretaryImport2069 เลยสำหรับวิชาชีพนี้' });
      return;
    }

    var matchEntry = null;
    var matchMethod = 'exact';
    if (candidateEntries.length === 1 && profGroups.length === 1) {
      matchEntry = candidateEntries[0];
      matchMethod = 'single';
    } else if (g.specialty) {
      matchEntry = candidateEntries.filter(function (e) { return e.specialtyText && e.specialtyText === g.specialty; })[0];
      if (matchEntry) {
        matchMethod = 'specialty-exact';
      } else {
        // ป้ายสาขารวม (1 แถวเลขา ครอบหลายทีม) — ยืนยันจากไฟล์จริงแล้วว่ามีจริง 3 แถว เทียบด้วย token เดี่ยวๆ
        matchEntry = candidateEntries.filter(function (e) {
          return e.teamKind === 'specialty' && e.specialtyText && specialtyLabelTokens_(e.specialtyText).indexOf(g.specialty) !== -1;
        })[0];
        if (matchEntry) matchMethod = 'specialty-contains';
      }
    } else {
      var ordinalIndex = profGroups.indexOf(g) + 1;
      matchEntry = candidateEntries.filter(function (e) { return e.ordinal === ordinalIndex; })[0];
      matchMethod = 'ordinal';
    }

    if (!matchEntry) {
      result.unmatchedCommitteeGroups.push({ committee_code: code, profession: g.profession, reason: 'ไม่พบคณะ/สาขาที่ตรงกันใน SecretaryImport2069' });
      return;
    }
    usedEntries[secretaryEntries.indexOf(matchEntry)] = true;

    var embeddedByRole = {};
    g.secretaries.forEach(function (s) { (embeddedByRole[s.role] = embeddedByRole[s.role] || []).push(s.name); });
    var conflictFound = matchEntry.secretaries.some(function (s) {
      var embeddedNames = embeddedByRole[s.role] || [];
      return embeddedNames.length > 0 && embeddedNames.indexOf(s.name) === -1;
    });

    if (conflictFound) {
      result.conflicts.push({ committee_code: code, profession: g.profession, embedded: g.secretaries, fromSecretaryImport: matchEntry.secretaries, matchMethod: matchMethod });
    } else {
      result.matched.push({ committee_code: code, profession: g.profession, secretaries: matchEntry.secretaries, matchMethod: matchMethod });
    }
  });

  secretaryEntries.forEach(function (e, idx) {
    if (!usedEntries[idx]) {
      result.unmatchedSecretaryEntries.push({ profession: e.professionRaw, teamKind: e.teamKind, ordinal: e.ordinal, specialtyText: e.specialtyText, secretaries: e.secretaries });
    }
  });
  return result;
}

/**
 * Dry Run เท่านั้น (รันเองจาก Apps Script Editor, อ่านอย่างเดียว ไม่เขียน SecretaryMaster/CommitteeSecretaryMap/
 * ChairMaster เลยสักแถว) — ต้องมีชีต "CommitteeImport" (ข้อมูลใหม่จากแท็บ "กรรมการ") และ "SecretaryImport2069"
 * (จากแท็บ "เลขา") อยู่แล้วในสเปรดชีตก่อนรัน "SecretaryVerify2069" (จากแท็บ "เลขา2") ไม่บังคับ มีไว้ cross-check
 * เสริมเท่านั้น ผลลัพธ์ทั้งหมดดูได้จาก Logger.log (Apps Script Editor -> ดู Execution log)
 */
function analyzeSecretaryImport2069() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));

  var secSheet = ss.getSheetByName(SECRETARY_IMPORT_SHEET_NAME_);
  if (!secSheet) throw new Error('ไม่พบชีต "' + SECRETARY_IMPORT_SHEET_NAME_ + '" — คัดลอกแท็บ "เลขา" จาก Excel มาวางเป็นแท็บนี้ก่อน');
  var secRows = secSheet.getRange(1, 1, secSheet.getLastRow(), secSheet.getLastColumn()).getValues();
  var secretaryEntries = parseSecretaryImportGroups_(secRows);

  var result = joinSecretaryImportToCommitteeGroups_(ss, groups, secretaryEntries);

  Logger.log('=== analyzeSecretaryImport2069 สรุปรวม ===');
  Logger.log('คณะทั้งหมดใน CommitteeImport: ' + groups.length);
  Logger.log('จับคู่ได้ตรงกัน (ไม่ขัดแย้ง): ' + result.matched.length);
  Logger.log('จับคู่ได้แต่ "ขัดแย้ง" กับเลขาที่ฝังอยู่ในชีตกรรมการ (ต้องตรวจเอง ไม่เดาว่าแหล่งไหนถูก): ' + result.conflicts.length);
  Logger.log('คณะที่ไม่มีข้อมูลเลขาใน SecretaryImport2069 เลย (จะ fallback "ยังไม่ได้กำหนด"): ' + result.unmatchedCommitteeGroups.length);
  Logger.log('แถวเลขาใน SecretaryImport2069 ที่จับคู่คณะไม่ได้เลย: ' + result.unmatchedSecretaryEntries.length);

  Logger.log('--- รายการขัดแย้ง (CONFLICT — ต้องตรวจเอง) ---');
  result.conflicts.forEach(function (c) {
    Logger.log(c.committee_code + ' (' + c.profession + ') [' + c.matchMethod + '] | ชีตกรรมการ: ' +
      c.embedded.map(function (s) { return s.role + ':' + s.name; }).join(', ') +
      ' | SecretaryImport2069: ' + c.fromSecretaryImport.map(function (s) { return s.role + ':' + s.name; }).join(', '));
  });

  var containsMatches = result.matched.filter(function (m) { return m.matchMethod === 'specialty-contains'; })
    .concat(result.conflicts.filter(function (c) { return c.matchMethod === 'specialty-contains'; }));
  if (containsMatches.length) {
    Logger.log('--- จับคู่ด้วย contains-match (ป้ายสาขารวมหลายทีม — ตรวจทานละเอียดกว่าเคสอื่น) ---');
    containsMatches.forEach(function (m) {
      var secs = m.secretaries || m.fromSecretaryImport;
      Logger.log(m.committee_code + ' (' + m.profession + '): ' + secs.map(function (s) { return s.role + ':' + s.name; }).join(', '));
    });
  }

  Logger.log('--- ตัวอย่างคณะที่จับคู่สำเร็จ (สูงสุด 5 คณะ) ---');
  result.matched.slice(0, 5).forEach(function (m) {
    Logger.log(m.committee_code + ' (' + m.profession + ') [' + m.matchMethod + ']: ' +
      m.secretaries.map(function (s) { return s.role + ':' + s.name + ' (' + s.position + ', ' + s.org + ')'; }).join(' | '));
  });

  Logger.log('--- คณะที่ไม่มีข้อมูลเลขาเลย (จะแสดง "ยังไม่ได้กำหนด") ---');
  result.unmatchedCommitteeGroups.forEach(function (u) { Logger.log(u.committee_code + ' (' + u.profession + '): ' + u.reason); });

  if (result.unmatchedSecretaryEntries.length) {
    Logger.log('--- แถวเลขาที่จับคู่คณะไม่ได้เลย (ตรวจชื่อวิชาชีพ/จำนวนคณะให้ตรง) ---');
    result.unmatchedSecretaryEntries.forEach(function (u) {
      Logger.log(JSON.stringify(u.profession) + ' teamKind=' + u.teamKind + ' ordinal=' + u.ordinal + ' specialty=' + u.specialtyText +
        ' : ' + u.secretaries.map(function (s) { return s.role + ':' + s.name; }).join(', '));
    });
  }

  var verifySheet = ss.getSheetByName(SECRETARY_VERIFY_SHEET_NAME_);
  if (verifySheet) {
    var verifyRows = verifySheet.getRange(1, 1, verifySheet.getLastRow(), verifySheet.getLastColumn()).getValues();
    var filtered = filterOutPlaceholderDuplicates_(parseSecretaryVerifyEntries_(verifyRows));
    Logger.log('--- SecretaryVerify2069 (เลขา2) — ใช้ตรวจสอบเสริมเท่านั้น ไม่ใช่แหล่งหลัก ---');
    Logger.log('แถวที่ตัดออกเพราะชื่อเดิมซ้ำข้ามวิชาชีพ >=3 ครั้ง (placeholder ตามที่ผู้ใช้ยืนยัน): ' + filtered.excluded.length);
    Logger.log('แถวที่เหลือจริง (' + filtered.kept.length + ' แถว): ' +
      filtered.kept.map(function (e) { return e.professionRaw + ' > ' + e.name; }).join(' | '));
  } else {
    Logger.log('(ไม่พบชีต "' + SECRETARY_VERIFY_SHEET_NAME_ + '" — ข้ามการ cross-check เสริมนี้ ไม่กระทบผลหลัก)');
  }

  Logger.log('=== จบรายงาน Dry Run — ยังไม่เขียนข้อมูลจริงลงชีตไหนเลย ===');
  return result;
}

/**
 * Dry Run เท่านั้น (ไม่เขียนอะไรเลย) — เทียบ SecretaryImport2069 (ชนะกรณีขัดแย้งกับที่ฝังในชีตกรรมการ ตามที่
 * ผู้ใช้ยืนยันแล้ว 2026-11-17) กับข้อมูลที่มีอยู่จริงแล้วใน SecretaryMaster/CommitteeSecretaryMap (อาจ migrate
 * มาจากไฟล์เก่ารอบก่อน) — ผู้ใช้เลือกไว้ว่าถ้าคนเปลี่ยนให้ "อัปเดตทับด้วยข้อมูลใหม่" แต่ยังไม่ให้ลบแถวเดิมที่ไม่มี
 * ในไฟล์ใหม่อัตโนมัติ (ต้องตรวจเอง) รายงาน 4 กลุ่ม: toAdd (ยังไม่มีแถวเลย), toUpdate (มีแถวแล้วแต่ชื่อ/ตำแหน่ง/
 * หน่วยงานต่างจากไฟล์ใหม่), unchanged (ตรงกันอยู่แล้ว), orphanedExisting (มีแถวเดิมแต่ไม่มีคู่ในไฟล์ใหม่ — เก็บไว้
 * ให้ตรวจเอง ไม่ลบ) จับคู่แถวเดิม<->ใหม่ด้วย committee_code+role+sequence (sequence นับลำดับการปรากฏในกลุ่ม
 * เดียวกับที่ migrateCommitteeSecretaryMap() เดิมใช้ — ไม่แยกนับต่อ role เพื่อให้ตรงกับของเดิมที่มีอยู่แล้ว)
 * ขั้นต่อไป (ยังไม่เขียนรอบนี้): migrateSecretaryImport2069ToMaster() อัปเดตจริงตามผลนี้ หลังผู้ใช้ตรวจแล้ว
 */
function analyzeSecretaryMasterDiff() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var secSheet = ss.getSheetByName(SECRETARY_IMPORT_SHEET_NAME_);
  if (!secSheet) throw new Error('ไม่พบชีต "' + SECRETARY_IMPORT_SHEET_NAME_ + '" — คัดลอกแท็บ "เลขา" จาก Excel มาวางเป็นแท็บนี้ก่อน');
  var secRows = secSheet.getRange(1, 1, secSheet.getLastRow(), secSheet.getLastColumn()).getValues();
  var secretaryEntries = parseSecretaryImportGroups_(secRows);
  var joinResult = joinSecretaryImportToCommitteeGroups_(ss, groups, secretaryEntries);

  var finalByCommittee = {};
  joinResult.matched.concat(joinResult.conflicts).forEach(function (r) {
    finalByCommittee[r.committee_code] = r.secretaries || r.fromSecretaryImport;
  });

  var mapSheet = ss.getSheetByName(SHEET.COMMITTEE_SECRETARY_MAP);
  var secMasterSheet = ss.getSheetByName(SHEET.SECRETARY_MASTER);
  var existingSecretariesById = {};
  if (secMasterSheet) readSheetAsObjects_(secMasterSheet).forEach(function (r) { existingSecretariesById[r.secretary_id] = r; });
  var existingMapRows = mapSheet ? readSheetAsObjects_(mapSheet).filter(function (r) { return r.active; }) : [];
  var existingByCommittee = {};
  existingMapRows.forEach(function (r) { (existingByCommittee[r.committee_code] = existingByCommittee[r.committee_code] || []).push(r); });

  var toAdd = [], toUpdate = [], unchanged = [], orphanedExisting = [];

  Object.keys(finalByCommittee).forEach(function (code) {
    var finalSecs = finalByCommittee[code];
    var existingRowsHere = existingByCommittee[code] || [];
    var matchedExistingKeys = {};

    finalSecs.forEach(function (s, idx) {
      var seq = idx + 1;
      var existingRow = existingRowsHere.filter(function (r) { return r.role === s.role && Number(r.sequence || 0) === seq; })[0];
      if (!existingRow) {
        toAdd.push({ committee_code: code, role: s.role, sequence: seq, name: s.name, position: s.position, org: s.org });
        return;
      }
      matchedExistingKeys[existingRow.map_id] = true;
      var existingSec = existingSecretariesById[existingRow.secretary_id];
      var sameName = existingSec && existingSec.name === s.name;
      var samePosition = existingSec && existingSec.position === s.position;
      var sameOrg = existingSec && existingSec.organization === s.org;
      if (existingSec && sameName && samePosition && sameOrg) {
        unchanged.push({ committee_code: code, role: s.role, name: s.name });
      } else {
        toUpdate.push({
          committee_code: code, role: s.role, sequence: seq,
          oldName: existingSec ? existingSec.name : '(ไม่พบ secretary_id เดิม)',
          oldPosition: existingSec ? existingSec.position : '', oldOrg: existingSec ? existingSec.organization : '',
          newName: s.name, newPosition: s.position, newOrg: s.org,
        });
      }
    });

    existingRowsHere.forEach(function (r) {
      if (!matchedExistingKeys[r.map_id]) {
        var sec = existingSecretariesById[r.secretary_id];
        orphanedExisting.push({ committee_code: code, role: r.role, sequence: r.sequence, name: sec ? sec.name : '(ไม่พบ)' });
      }
    });
  });

  Logger.log('=== analyzeSecretaryMasterDiff สรุปรวม (เทียบ SecretaryImport2069 กับ SecretaryMaster/CommitteeSecretaryMap ปัจจุบัน) ===');
  Logger.log('จะเพิ่มใหม่ (WOULD ADD): ' + toAdd.length);
  Logger.log('จะอัปเดตทับ (WOULD UPDATE — ของเดิมกับไฟล์ใหม่ไม่ตรงกัน): ' + toUpdate.length);
  Logger.log('ตรงกันอยู่แล้ว (UNCHANGED): ' + unchanged.length);
  Logger.log('มีอยู่เดิมแต่ไม่มีในไฟล์ใหม่ (จะไม่ลบอัตโนมัติ — ตรวจเอง): ' + orphanedExisting.length);

  Logger.log('--- WOULD ADD ---');
  toAdd.forEach(function (a) { Logger.log(a.committee_code + ' ' + a.role + '#' + a.sequence + ': ' + a.name + ' (' + a.position + ', ' + a.org + ')'); });

  Logger.log('--- WOULD UPDATE ---');
  toUpdate.forEach(function (u) {
    Logger.log(u.committee_code + ' ' + u.role + '#' + u.sequence + ' | เดิม: ' + u.oldName + ' (' + u.oldPosition + ', ' + u.oldOrg + ')' +
      ' -> ใหม่: ' + u.newName + ' (' + u.newPosition + ', ' + u.newOrg + ')');
  });

  Logger.log('--- มีอยู่เดิมแต่ไม่มีในไฟล์ใหม่ (ตรวจเอง — ไม่ลบอัตโนมัติ) ---');
  orphanedExisting.forEach(function (o) { Logger.log(o.committee_code + ' ' + o.role + '#' + o.sequence + ': ' + o.name); });

  Logger.log('=== จบรายงาน Dry Run — ยังไม่เขียนข้อมูลจริงลงชีตไหนเลย ===');
  return { toAdd: toAdd, toUpdate: toUpdate, unchanged: unchanged, orphanedExisting: orphanedExisting };
}

/**
 * ขั้นที่ 3e (รันเองเท่านั้น — เขียนจริง ต้องตรวจผล analyzeSecretaryMasterDiff() แล้วก่อนรันนี้): อัปเดต
 * SecretaryMaster/CommitteeSecretaryMap จริงด้วยข้อมูลจาก SecretaryImport2069 ตามกฎที่ผู้ใช้ยืนยันแล้ว
 * (2026-11-17): SecretaryImport2069 ชนะเสมอถ้าขัดแย้งกับที่ฝังในชีตกรรมการ, อัปเดตทับแถวเดิมที่คนเปลี่ยน,
 * แถวเดิมที่ไม่มีคู่ในไฟล์ใหม่ปิดใช้งาน (active=false) ไม่ลบ (กันคนเดิมถูกนับ 2 บทบาทซ้อนในคณะเดียวกัน)
 * ไม่แตะ ChairMaster/CommitteeMemberMap/WorkflowMaster/current_state/StatusHistory เลย — ขอบเขตรอบนี้เฉพาะ
 * เลขา/ผู้ช่วยเลขาเท่านั้น ปลอดภัยรันซ้ำได้ (idempotent — รันซ้ำแล้วไม่มีอะไรเปลี่ยนถ้าข้อมูลไม่เปลี่ยน)
 */
function migrateSecretaryImport2069ToMaster() {
  var ss = getSpreadsheet_();
  var groups = buildCommitteeGroups_(readCommitteeImportRaw_(ss));
  var secSheet = ss.getSheetByName(SECRETARY_IMPORT_SHEET_NAME_);
  if (!secSheet) throw new Error('ไม่พบชีต "' + SECRETARY_IMPORT_SHEET_NAME_ + '" — คัดลอกแท็บ "เลขา" จาก Excel มาวางเป็นแท็บนี้ก่อน');
  var secRows = secSheet.getRange(1, 1, secSheet.getLastRow(), secSheet.getLastColumn()).getValues();
  var secretaryEntries = parseSecretaryImportGroups_(secRows);
  var joinResult = joinSecretaryImportToCommitteeGroups_(ss, groups, secretaryEntries);

  var finalByCommittee = {};
  joinResult.matched.concat(joinResult.conflicts).forEach(function (r) {
    finalByCommittee[r.committee_code] = r.secretaries || r.fromSecretaryImport;
  });

  ensureSheet_(ss, SHEET.SECRETARY_MASTER, SHEET_HEADERS[SHEET.SECRETARY_MASTER]);
  ensureSheet_(ss, SHEET.COMMITTEE_SECRETARY_MAP, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP]);
  var secMasterSheet = ss.getSheetByName(SHEET.SECRETARY_MASTER);
  var mapSheet = ss.getSheetByName(SHEET.COMMITTEE_SECRETARY_MAP);

  var existingSecIndex = buildExistingSecretaryIndex_(ss);
  var nextSecNum = Object.keys(existingSecIndex).length
    ? Math.max.apply(null, Object.values(existingSecIndex).map(function (id) { return Number(String(id).replace('SEC', '')) || 0; })) + 1
    : 1;

  function resolveSecretaryId(s) {
    var key = secretaryDedupeKey_(s.name, s.position, s.org);
    if (existingSecIndex[key]) return existingSecIndex[key];
    var id = 'SEC' + String(nextSecNum).padStart(3, '0');
    appendRowByHeader_(secMasterSheet, SHEET_HEADERS[SHEET.SECRETARY_MASTER], {
      secretary_id: id, name: s.name, position: s.position, organization: s.org, province: '',
      email: '', phone: '', active: true, note: '',
    });
    existingSecIndex[key] = id;
    nextSecNum++;
    return id;
  }

  var existingMapRowsAll = readSheetAsObjects_(mapSheet);
  var existingByCommittee = {};
  existingMapRowsAll.forEach(function (r) { if (r.active) (existingByCommittee[r.committee_code] = existingByCommittee[r.committee_code] || []).push(r); });

  var mapNum = existingMapRowsAll.length + 1;
  var added = 0, updated = 0, deactivated = 0;

  Object.keys(finalByCommittee).forEach(function (code) {
    var g = groups.filter(function (gr) { return committeeCode_(ss, gr) === code; })[0];
    var finalSecs = finalByCommittee[code];
    var existingRowsHere = existingByCommittee[code] || [];
    var matchedKeys = {};

    finalSecs.forEach(function (s, idx) {
      var seq = idx + 1;
      var secretaryId = resolveSecretaryId(s);
      var existingRow = existingRowsHere.filter(function (r) { return r.role === s.role && Number(r.sequence || 0) === seq; })[0];

      if (existingRow) {
        matchedKeys[existingRow.map_id] = true;
        if (existingRow.secretary_id !== secretaryId) {
          updateRowByHeaderWhere_(mapSheet, function (row) { return row.map_id === existingRow.map_id; }, { secretary_id: secretaryId });
          updated++;
        }
        return;
      }

      appendRowByHeader_(mapSheet, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP], {
        map_id: 'MAP' + String(mapNum).padStart(3, '0'), committee_code: code,
        profession: g ? g.profession : '', field: g ? g.field : '', specialty: g ? g.specialty : '', team_no: g ? g.teamNo : '',
        secretary_id: secretaryId, role: s.role, sequence: seq, active: true, note: '',
      });
      if (g) writeTeamNoCell_(mapSheet, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP], mapSheet.getLastRow(), g.teamNo);
      mapNum++; added++;
    });

    existingRowsHere.forEach(function (r) {
      if (!matchedKeys[r.map_id]) {
        updateRowByHeaderWhere_(mapSheet, function (row) { return row.map_id === r.map_id; }, { active: false });
        deactivated++;
      }
    });
  });

  Logger.log('=== migrateSecretaryImport2069ToMaster เสร็จ — เพิ่มใหม่ ' + added + ' แถว, อัปเดต ' + updated +
    ' แถว, ปิดใช้งาน (active=false) แถวเก่าที่ไม่มีคู่ในไฟล์ใหม่ ' + deactivated + ' แถว ===');
}

/**
 * ===== นำเข้าโครงสร้างคณะกรรมการเต็มรูปแบบจาก committee_relational.xlsx (2026-11-17) =====
 * แทนที่ SecretaryImport2069 ที่ทำไปก่อนหน้าทั้งหมด (ผู้ใช้ยืนยันแล้ว "แทนทั้งหมด") — ไฟล์นี้สร้างจากชีต "กรรมการ"
 * เท่านั้น (ของไฟล์ 1อวช121069(1).xlsx) ห้ามใช้ข้อมูลจากเลขา/เลขา2 เลยตามที่ไฟล์ระบุไว้ในชีต "คำแนะนำ" ของมันเอง
 * โครงสร้างเป็นตารางสัมพันธ์ PK/FK จริง (positions/committees/people/organizations/job_titles/committee_members)
 * ยืนยันจากไฟล์จริงแล้ว (Excel COM dump 2026-11-17) — ไม่ใช่การเดา Apps Script อ่านไฟล์ .xlsx ในเครื่องไม่ได้
 * จึงดึงข้อมูลทั้ง 6 ตารางฝังเป็น array ไว้ใน RelDataSeed.gs แทน (ไม่ต้องให้ผู้ใช้คัดลอก-วางเอง):
 *   positions -> RelPositions, committees -> RelCommittees, people -> RelPeople,
 *   organizations -> RelOrganizations, job_titles -> RelJobTitles, committee_members -> RelCommitteeMembers
 * (ไม่ใช้: roles — ชุดค่าคงที่ 5 ค่า ยืนยันแล้วตรงกับ ROLE_BY_ID_ ด้านล่าง / source_rows — ไม่จำเป็น เพราะ
 * committee_members.source_row_id เรียงตามแถวต้นฉบับอยู่แล้ว (ยืนยันจากไฟล์จริง: เพิ่มขึ้นตลอดไม่มีย้อน) ใช้เป็น
 * sort key ภายในบทบาทได้ตรงๆ ไม่ต้อง join excel_row เพิ่ม / review_issues, รายชื่อดูง่าย — ตามที่ผู้ใช้กำหนดไว้
 * ชัดเจนว่าเป็นรายการให้ตรวจสอบ/มุมมองประกอบเท่านั้น ห้ามนำเข้าเป็นข้อมูลจริง)
 *
 * ลำดับงาน: seedRelCommitteeImportTabs() (รันเองครั้งเดียว เขียนแท็บ Rel* 6 แท็บ, idempotent รันซ้ำได้) ->
 * analyzeRelCommitteeImport() (อ่านอย่างเดียว ตรวจ FK ครบ + สรุปจำนวน, ไม่เขียนอะไร) -> ผู้ใช้ตรวจสอบ (เทียบ
 * จำนวนตำแหน่ง/คณะ/รายการแต่งตั้งกับไฟล์แนบ) -> migrateCommitteeRosterFromRelational() (รันเองเท่านั้น, สำรอง
 * ชีตเดิมอัตโนมัติก่อนเขียนทับ, ล้าง+เขียนใหม่ทั้งหมดทุกครั้งที่รัน = idempotent โดยธรรมชาติ)
 */
var REL_POSITIONS_SHEET_ = 'RelPositions';
var REL_COMMITTEES_SHEET_ = 'RelCommittees';
var REL_PEOPLE_SHEET_ = 'RelPeople';
var REL_ORGANIZATIONS_SHEET_ = 'RelOrganizations';
var REL_JOB_TITLES_SHEET_ = 'RelJobTitles';
var REL_COMMITTEE_MEMBERS_SHEET_ = 'RelCommitteeMembers';

/** role_id -> ชื่อบทบาท ยืนยันจากชีต "roles" จริงในไฟล์ (1-5, ค่าคงที่ปิด ไม่เปลี่ยน) */
var ROLE_BY_ID_ = { 1: 'ประธานกรรมการ', 2: 'กรรมการ', 3: 'เลขานุการ', 4: 'ผู้ช่วยเลขานุการ', 5: 'ไม่ระบุ' };
/** ลำดับการแสดงผลตามที่ผู้ใช้กำหนด */
var ROLE_DISPLAY_ORDER_ = ['ประธานกรรมการ', 'กรรมการ', 'เลขานุการ', 'ผู้ช่วยเลขานุการ', 'ไม่ระบุ'];

/** อ่านแท็บ Rel* 1 แท็บเป็น array of objects (header-based) — throw ข้อความชัดเจนบอกชื่อแท็บที่ต้องคัดลอกถ้าไม่พบ */
function readRelSheet_(ss, sheetName, originalTabHint) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('ไม่พบชีต "' + sheetName + '" — คัดลอกแท็บ "' + originalTabHint +
    '" จาก committee_relational.xlsx มาวางเป็นแท็บนี้ก่อน (ชื่อแท็บต้องตรงเป๊ะ "' + sheetName + '")');
  return readSheetAsObjects_(sheet);
}

/**
 * อ่านทุกแท็บ Rel* + build lookup table พร้อม resolve committee_code/profession/field/specialty/team_no ของทุก
 * คณะไว้ล่วงหน้า (ครั้งเดียว ใช้ร่วมกันทั้ง analyze/migrate) — ใช้ PK (position_id/committee_id/person_id/
 * organization_id/job_title_id) เชื่อมข้อมูลทั้งหมด ไม่จับคู่ด้วยชื่อ/ลำดับแถวเลย (ตามข้อกำหนดข้อ 3)
 */
function buildRelCommitteeData_(ss) {
  var positions = readRelSheet_(ss, REL_POSITIONS_SHEET_, 'positions');
  var committees = readRelSheet_(ss, REL_COMMITTEES_SHEET_, 'committees');
  var people = readRelSheet_(ss, REL_PEOPLE_SHEET_, 'people');
  var organizations = readRelSheet_(ss, REL_ORGANIZATIONS_SHEET_, 'organizations');
  var jobTitles = readRelSheet_(ss, REL_JOB_TITLES_SHEET_, 'job_titles');
  var members = readRelSheet_(ss, REL_COMMITTEE_MEMBERS_SHEET_, 'committee_members');

  var positionsById = {}; positions.forEach(function (p) { positionsById[String(p.position_id)] = p; });
  var peopleById = {}; people.forEach(function (p) { peopleById[String(p.person_id)] = p; });
  var orgsById = {}; organizations.forEach(function (o) { orgsById[String(o.organization_id)] = o; });
  var jobTitlesById = {}; jobTitles.forEach(function (j) { jobTitlesById[String(j.job_title_id)] = j; });

  var committeesById = {};
  committees.forEach(function (c) {
    var positionId = Number(c.position_id);
    var profession = PROFESSION_BY_NUMBER_[positionId] || ('วิชาชีพลำดับ ' + positionId + ' (ไม่พบชื่อ)');
    var code = committeeProfessionCode_(ss, positionId, profession) + '-' + String(c.team_code).trim();
    var parenMatch = String(c.committee_name || '').match(/\(([^)]+)\)/);
    var fs = parseFieldSpecialtyText_(parenMatch ? parenMatch[1] : '');
    committeesById[String(c.committee_id)] = {
      code: code, profession: profession, field: fs.field, specialty: fs.specialty,
      team_no: String(c.team_code).trim(), position_id: positionId,
    };
  });

  return {
    positions: positions, committees: committees, members: members,
    positionsById: positionsById, committeesById: committeesById, peopleById: peopleById,
    orgsById: orgsById, jobTitlesById: jobTitlesById,
  };
}

/** ตรวจ FK ของทุกแถวใน RelCommitteeMembers ให้ครบก่อนบันทึกจริง (ตามข้อกำหนด "ตรวจสอบรหัสอ้างอิงให้ครบก่อนบันทึก")
 *  คืน array ของข้อความปัญหา — ว่าง [] ถ้าไม่มีปัญหาเลย */
function validateRelCommitteeFks_(data) {
  var issues = [];
  data.members.forEach(function (m, idx) {
    var rowNo = idx + 2; // แถวจริงบนชีต (header = แถว 1)
    if (!data.committeesById[String(m.committee_id)]) issues.push('แถว ' + rowNo + ': committee_id=' + m.committee_id + ' ไม่พบใน RelCommittees');
    if (!data.peopleById[String(m.person_id)]) issues.push('แถว ' + rowNo + ': person_id=' + m.person_id + ' ไม่พบใน RelPeople');
    if (!ROLE_BY_ID_[Number(m.role_id)]) issues.push('แถว ' + rowNo + ': role_id=' + m.role_id + ' ไม่อยู่ใน 1-5 ที่รู้จัก');
    if (m.organization_id !== '' && m.organization_id !== null && m.organization_id !== undefined && !data.orgsById[String(m.organization_id)]) {
      issues.push('แถว ' + rowNo + ': organization_id=' + m.organization_id + ' ไม่พบใน RelOrganizations');
    }
    if (m.job_title_id !== '' && m.job_title_id !== null && m.job_title_id !== undefined && !data.jobTitlesById[String(m.job_title_id)]) {
      issues.push('แถว ' + rowNo + ': job_title_id=' + m.job_title_id + ' ไม่พบใน RelJobTitles');
    }
  });
  return issues;
}

/**
 * ขั้นที่ 0 (รันเองเท่านั้น, ทำครั้งเดียว): สร้าง/เขียนข้อมูลแท็บ Rel* 6 แท็บจากข้อมูลที่ฝังไว้ใน RelDataSeed.gs
 * (ดึงจาก committee_relational.xlsx ด้วย Excel COM จริง ไม่ใช่เดา — ดู docstring บน RelDataSeed.gs) แทนการให้
 * ผู้ใช้คัดลอก-วางเอง 6 แท็บด้วยมือ (Apps Script อ่านไฟล์ .xlsx ในเครื่องไม่ได้) ล้าง+เขียนใหม่ทุกครั้งที่รัน
 * (idempotent — รันซ้ำได้ปลอดภัย ผลลัพธ์เหมือนเดิมเสมอ) team_code ('1.10' ฯลฯ) ป้องกัน Sheets auto-coerce เป็น
 * ตัวเลขตัดเลข 0 ท้าย ด้วยเทคนิคเดียวกับ writeTeamNoCell_ (setNumberFormat('@') ทีละเซลล์ทันทีหลัง setValues())
 */
function seedRelCommitteeImportTabs() {
  var ss = getSpreadsheet_();
  var sheets = [
    { name: REL_POSITIONS_SHEET_, headers: ['position_id', 'position_name'], data: getRelPositionsSeed_() },
    { name: REL_COMMITTEES_SHEET_, headers: ['committee_id', 'position_id', 'team_code', 'committee_name'], data: getRelCommitteesSeed_() },
    { name: REL_PEOPLE_SHEET_, headers: ['person_id', 'display_name', 'entity_type'], data: getRelPeopleSeed_() },
    { name: REL_ORGANIZATIONS_SHEET_, headers: ['organization_id', 'organization_name'], data: getRelOrganizationsSeed_() },
    { name: REL_JOB_TITLES_SHEET_, headers: ['job_title_id', 'job_title_name'], data: getRelJobTitlesSeed_() },
    { name: REL_COMMITTEE_MEMBERS_SHEET_, headers: ['member_id', 'committee_id', 'person_id', 'role_id', 'organization_id', 'job_title_id', 'source_row_id', 'source_column'], data: getRelCommitteeMembersSeed_() },
  ];

  sheets.forEach(function (s) {
    var sheet = ensureSheet_(ss, s.name, s.headers);
    if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
    sheet.getRange(2, 1, s.data.length, s.headers.length).setValues(s.data);
    Logger.log('เขียน "' + s.name + '" แล้ว: ' + s.data.length + ' แถว');
  });

  // ป้องกัน team_code ("1.10" ฯลฯ) ถูก Sheets ตีความเป็นตัวเลขแล้วตัดเลข 0 ท้าย — ต้องตั้ง text format ทีละเซลล์
  // ทันทีหลัง setValues() เท่านั้น (ตั้ง format ไว้ล่วงหน้าก่อนเขียนไม่ได้ผล ยืนยันแล้วจากโค้ดจุดอื่นในไฟล์นี้)
  var committeeSheet = ss.getSheetByName(REL_COMMITTEES_SHEET_);
  var teamCodeCol = ['committee_id', 'position_id', 'team_code', 'committee_name'].indexOf('team_code') + 1;
  getRelCommitteesSeed_().forEach(function (row, idx) {
    committeeSheet.getRange(idx + 2, teamCodeCol).setNumberFormat('@').setValue(String(row[2]));
  });

  Logger.log('=== seedRelCommitteeImportTabs เสร็จ — รัน analyzeRelCommitteeImport() ต่อเพื่อตรวจ FK ===');
}

/** ขั้นที่ 1 (อ่านอย่างเดียว): ตรวจ FK ครบ + สรุปจำนวนตำแหน่ง/คณะ/รายการแต่งตั้ง/แยกตามบทบาท เทียบกับไฟล์แนบได้ */
function analyzeRelCommitteeImport() {
  var ss = getSpreadsheet_();
  var data = buildRelCommitteeData_(ss);
  var issues = validateRelCommitteeFks_(data);

  var countByRole = {};
  var chairCountByCommittee = {};
  var distinctPersons = {};
  data.members.forEach(function (m) {
    var roleName = ROLE_BY_ID_[Number(m.role_id)] || ('role_id=' + m.role_id + ' ไม่รู้จัก');
    countByRole[roleName] = (countByRole[roleName] || 0) + 1;
    distinctPersons[String(m.person_id)] = true;
    if (Number(m.role_id) === 1) {
      var c = data.committeesById[String(m.committee_id)];
      if (c) chairCountByCommittee[c.code] = (chairCountByCommittee[c.code] || 0) + 1;
    }
  });
  var multiChairCommittees = Object.keys(chairCountByCommittee).filter(function (code) { return chairCountByCommittee[code] > 1; });

  Logger.log('=== analyzeRelCommitteeImport สรุปรวม ===');
  Logger.log('ตำแหน่ง (RelPositions): ' + data.positions.length + ' รายการ');
  Logger.log('คณะกรรมการ (RelCommittees): ' + data.committees.length + ' คณะ');
  Logger.log('รายการแต่งตั้งทั้งหมด (RelCommitteeMembers): ' + data.members.length + ' รายการ, บุคคล/ตำแหน่งที่ไม่ซ้ำกัน ' +
    Object.keys(distinctPersons).length + ' รายการ');
  Logger.log('แยกตามบทบาท: ' + Object.keys(countByRole).map(function (r) { return r + '(' + countByRole[r] + ')'; }).join(', '));
  Logger.log('คณะที่มีประธานกรรมการมากกว่า 1 คน (' + multiChairCommittees.length + ' คณะ — ChairMaster จะเก็บแค่คนแรกตามแถวต้นฉบับ ' +
    'เพื่อไม่กระทบฟอร์มลงทะเบียน, CommitteeRoster เก็บครบทุกคน): ' + multiChairCommittees.join(', '));
  if (issues.length) {
    Logger.log('=== พบปัญหา FK ' + issues.length + ' จุด — ห้าม migrate จนกว่าจะแก้ ===');
    issues.slice(0, 50).forEach(function (m) { Logger.log(m); });
    if (issues.length > 50) Logger.log('...และอีก ' + (issues.length - 50) + ' จุด');
  } else {
    Logger.log('=== FK ครบทุกจุด พร้อม migrate ===');
  }
}

/**
 * ขั้นที่ 2 (รันเองเท่านั้น หลัง analyzeRelCommitteeImport() ไม่มีปัญหา FK แล้ว): import จริง — สำรองชีตเดิมก่อน
 * เสมอ (ตามข้อกำหนด "สำรองข้อมูลเดิมก่อนเปลี่ยน") แล้วล้าง+เขียนใหม่ทั้งหมด (full replace ตามที่ผู้ใช้ยืนยัน
 * "แทนทั้งหมด" — แทนที่ผลงาน SecretaryImport2069 รอบก่อนหน้าด้วย) รันซ้ำได้ปลอดภัยเสมอ (ผลลัพธ์เหมือนเดิมทุกครั้ง
 * เพราะล้างก่อนเขียนใหม่ทุกรอบ ไม่สะสม — idempotent โดยธรรมชาติ)
 */
function migrateCommitteeRosterFromRelational() {
  var ss = getSpreadsheet_();
  var data = buildRelCommitteeData_(ss);
  var issues = validateRelCommitteeFks_(data);
  if (issues.length) {
    throw new Error('พบปัญหา FK ' + issues.length + ' จุด — รัน analyzeRelCommitteeImport() ดูรายละเอียดแล้วแก้ไฟล์ก่อน ' +
      'ไม่เขียนอะไรเลยรอบนี้: ' + issues.slice(0, 5).join(' | ') + (issues.length > 5 ? ' ...' : ''));
  }

  var targetSheetNames = [SHEET.CHAIR_MASTER, SHEET.SECRETARY_MASTER, SHEET.COMMITTEE_MEMBER_MAP,
    SHEET.COMMITTEE_SECRETARY_MAP, SHEET.COMMITTEE_ROSTER];
  var backupSuffix = ' backup ' + Utilities.formatDate(now_(), Session.getScriptTimeZone() || 'Asia/Bangkok', 'yyyy-MM-dd HHmmss');
  targetSheetNames.forEach(function (name) {
    var existing = ss.getSheetByName(name);
    if (existing && existing.getLastRow() > 1) {
      var backup = existing.copyTo(ss);
      backup.setName((name + backupSuffix).substring(0, 100));
      Logger.log('สำรอง "' + name + '" ไว้ที่ "' + backup.getName() + '" (' + (existing.getLastRow() - 1) + ' แถวเดิม)');
    }
  });

  var chairSheet = ensureSheet_(ss, SHEET.CHAIR_MASTER, SHEET_HEADERS[SHEET.CHAIR_MASTER]);
  var secSheet = ensureSheet_(ss, SHEET.SECRETARY_MASTER, SHEET_HEADERS[SHEET.SECRETARY_MASTER]);
  var memberMapSheet = ensureSheet_(ss, SHEET.COMMITTEE_MEMBER_MAP, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER_MAP]);
  var secMapSheet = ensureSheet_(ss, SHEET.COMMITTEE_SECRETARY_MAP, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP]);
  var rosterSheet = ensureSheet_(ss, SHEET.COMMITTEE_ROSTER, SHEET_HEADERS[SHEET.COMMITTEE_ROSTER]);

  [chairSheet, secSheet, memberMapSheet, secMapSheet, rosterSheet].forEach(function (sheet) {
    if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
  });

  // เรียงตาม source_row_id (= ลำดับแถวต้นฉบับจริง ยืนยันจากไฟล์ว่าเพิ่มขึ้นตลอดไม่มีย้อน) ก่อนประมวลผล เพื่อให้
  // "คนแรกของคณะ/บทบาท" ที่เลือกไว้ (ประธานกรรมการคนแรก, ลำดับกรรมการ/เลขา) ตรงกับต้นฉบับเป๊ะเสมอ
  var sortedMembers = data.members.slice().sort(function (a, b) { return Number(a.source_row_id) - Number(b.source_row_id); });

  var chairWrittenForCommittee = {}; // committee_code -> true (เขียนแค่คนแรก กัน buildCommitteeLookupForRegisterForm_ เพี้ยน)
  var memberSeqByCommittee = {};
  var secretaryIdByPersonId = {}; // person_id -> secretary_id (dedupe ด้วย PK จริง แม่นกว่า name+position+org เดิม)
  var secMapSeqByCommitteeRole = {};
  var chairNum = 1, secNum = 1, memberMapNum = 1, secMapNum = 1, rosterNum = 1;
  var countByRole = {};

  sortedMembers.forEach(function (m) {
    var committee = data.committeesById[String(m.committee_id)];
    var person = data.peopleById[String(m.person_id)];
    var roleId = Number(m.role_id);
    var roleName = ROLE_BY_ID_[roleId];
    var orgName = (m.organization_id !== '' && m.organization_id !== null && m.organization_id !== undefined)
      ? (data.orgsById[String(m.organization_id)].organization_name || '') : '';
    var jobTitleName = (m.job_title_id !== '' && m.job_title_id !== null && m.job_title_id !== undefined)
      ? (data.jobTitlesById[String(m.job_title_id)].job_title_name || '') : '';

    countByRole[roleName] = (countByRole[roleName] || 0) + 1;

    // CommitteeRoster — เก็บทุกรายการแต่งตั้งแบบเต็ม ไม่ตัดทอน (ตามข้อกำหนดข้อ 4)
    appendRowByHeader_(rosterSheet, SHEET_HEADERS[SHEET.COMMITTEE_ROSTER], {
      roster_id: 'ROST' + String(rosterNum).padStart(4, '0'), committee_code: committee.code,
      profession: committee.profession, field: committee.field, specialty: committee.specialty, team_no: committee.team_no,
      role: roleName, person_name: person.display_name, entity_type: person.entity_type,
      organization: orgName, job_title: jobTitleName, sequence: Number(m.source_row_id), active: true, note: '',
    });
    writeTeamNoCell_(rosterSheet, SHEET_HEADERS[SHEET.COMMITTEE_ROSTER], rosterSheet.getLastRow(), committee.team_no);
    rosterNum++;

    if (roleId === 1 && !chairWrittenForCommittee[committee.code]) {
      chairWrittenForCommittee[committee.code] = true;
      appendRowByHeader_(chairSheet, SHEET_HEADERS[SHEET.CHAIR_MASTER], {
        chair_id: 'CHAIR' + String(chairNum).padStart(3, '0'), committee_code: committee.code,
        profession: committee.profession, field: committee.field, specialty: committee.specialty, team_no: committee.team_no,
        chair_name: person.display_name, chair_position: jobTitleName, organization: orgName, province: '',
        active: true, start_date: now_(), end_date: '', note: person.entity_type === 'office' ? 'แต่งตั้งโดยตำแหน่ง' : '',
      });
      writeTeamNoCell_(chairSheet, SHEET_HEADERS[SHEET.CHAIR_MASTER], chairSheet.getLastRow(), committee.team_no);
      chairNum++;
    } else if (roleId === 2) {
      var seq = (memberSeqByCommittee[committee.code] = (memberSeqByCommittee[committee.code] || 0) + 1);
      appendRowByHeader_(memberMapSheet, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER_MAP], {
        map_id: 'MEM' + String(memberMapNum).padStart(4, '0'), committee_code: committee.code,
        profession: committee.profession, field: committee.field, specialty: committee.specialty, team_no: committee.team_no,
        member_name: person.display_name, sequence: seq, active: true, note: '',
      });
      writeTeamNoCell_(memberMapSheet, SHEET_HEADERS[SHEET.COMMITTEE_MEMBER_MAP], memberMapSheet.getLastRow(), committee.team_no);
      memberMapNum++;
    } else if (roleId === 3 || roleId === 4) {
      var secretaryId = secretaryIdByPersonId[String(m.person_id)];
      if (!secretaryId) {
        secretaryId = 'SEC' + String(secNum).padStart(3, '0');
        appendRowByHeader_(secSheet, SHEET_HEADERS[SHEET.SECRETARY_MASTER], {
          secretary_id: secretaryId, name: person.display_name, position: jobTitleName, organization: orgName,
          province: '', email: '', phone: '', active: true, note: '',
        });
        secretaryIdByPersonId[String(m.person_id)] = secretaryId;
        secNum++;
      }
      var roleKey = committee.code + '||' + roleName;
      var mapSeq = (secMapSeqByCommitteeRole[roleKey] = (secMapSeqByCommitteeRole[roleKey] || 0) + 1);
      appendRowByHeader_(secMapSheet, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP], {
        map_id: 'MAP' + String(secMapNum).padStart(4, '0'), committee_code: committee.code,
        profession: committee.profession, field: committee.field, specialty: committee.specialty, team_no: committee.team_no,
        secretary_id: secretaryId, role: roleName, sequence: mapSeq, active: true, note: '',
      });
      writeTeamNoCell_(secMapSheet, SHEET_HEADERS[SHEET.COMMITTEE_SECRETARY_MAP], secMapSheet.getLastRow(), committee.team_no);
      secMapNum++;
    }
    // roleId===5 (ไม่ระบุ) หรือประธานกรรมการคนที่ 2 ขึ้นไปของคณะเดียวกัน — อยู่ใน CommitteeRoster ครบแล้ว
    // ไม่มีชีต legacy ไหนรองรับโครงสร้างนี้โดยตรง (ตามที่ตัดสินใจไว้ ดู docstring ด้านบน)
  });

  Logger.log('=== migrateCommitteeRosterFromRelational เสร็จ ===');
  Logger.log('CommitteeRoster: ' + (rosterNum - 1) + ' แถว (ครบทุกรายการแต่งตั้งจากไฟล์ ' + data.members.length + ' แถว)');
  Logger.log('ChairMaster: ' + (chairNum - 1) + ' แถว (1 ต่อคณะ — คนแรกตามแถวต้นฉบับ), SecretaryMaster: ' + (secNum - 1) +
    ' คน (dedupe ด้วย person_id จริง), CommitteeMemberMap: ' + (memberMapNum - 1) + ' แถว, CommitteeSecretaryMap: ' + (secMapNum - 1) + ' แถว');
  Logger.log('แยกตามบทบาท: ' + Object.keys(countByRole).map(function (r) { return r + '(' + countByRole[r] + ')'; }).join(', '));
}

/**
 * รายชื่อเต็มของคณะกรรมการ 1 คณะ ทุกบทบาท (ประธาน/กรรมการ/เลขา/ผู้ช่วยเลขา/ไม่ระบุ) พร้อมตำแหน่งงาน+หน่วยงาน —
 * source of truth เต็มจาก CommitteeRoster (2026-11-17) ต่างจาก findChairAndSecretaryByCommitteeCode_ เดิมที่คืน
 * แค่ชื่อเดี่ยวต่อบทบาท (ใช้กับฟอร์มลงทะเบียน/ChairMaster ไม่พอสำหรับ "แสดงกรรมการ/เลขา/ผู้ช่วยเลขาทุกคน" ตาม
 * ข้อกำหนดหน้าจอใหม่) เรียงตาม ROLE_DISPLAY_ORDER_ แล้วตาม sequence (source_row_id ต้นฉบับ) ภายในบทบาทเดียวกัน
 * คืน array ว่าง [] ถ้าไม่พบคณะนี้เลย (ผู้เรียกแสดง "ไม่พบข้อมูลคณะกรรมการของตำแหน่งนี้" เอง ไม่ใส่ placeholder)
 */
function findCommitteeRosterByCode_(ss, committeeCode) {
  if (!committeeCode) return [];
  var sheet = ss.getSheetByName(SHEET.COMMITTEE_ROSTER);
  if (!sheet) return [];
  var rows = readSheetAsObjects_(sheet).filter(function (r) { return r.active && r.committee_code === committeeCode; });
  if (!rows.length) return [];

  var byRole = {};
  rows.forEach(function (r) { (byRole[r.role] = byRole[r.role] || []).push(r); });
  Object.keys(byRole).forEach(function (role) {
    byRole[role].sort(function (a, b) { return Number(a.sequence || 0) - Number(b.sequence || 0); });
  });

  return ROLE_DISPLAY_ORDER_.filter(function (role) { return byRole[role] && byRole[role].length; }).map(function (role) {
    return {
      role: role,
      entries: byRole[role].map(function (r) {
        return { name: r.person_name, entityType: r.entity_type, organization: r.organization, jobTitle: r.job_title };
      }),
    };
  });
}
