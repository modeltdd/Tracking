/**
 * ติดตั้งระบบ — สร้าง Spreadsheet + ชีตทั้ง 7 + seed ข้อมูลตั้งต้น
 *
 * วิธีรัน (ครั้งแรกเท่านั้น):
 *   1. เปิดโปรเจกต์นี้ใน Apps Script Editor (script.google.com) ด้วยบัญชีที่จะเป็นผู้ดูแลระบบ
 *   2. เลือกฟังก์ชัน installSystem จากแถบด้านบน แล้วกด Run
 *   3. อนุญาตสิทธิ์ (OAuth consent) ตามที่ระบบขอ
 *   4. ดู Log (Ctrl+Enter หรือ View > Logs) จะพบลิงก์ Spreadsheet ที่สร้างขึ้น
 * รันซ้ำได้อย่างปลอดภัย — ฟังก์ชันนี้ไม่เขียนทับข้อมูลที่มีอยู่แล้ว (idempotent)
 */
function installSystem() {
  var ss = getSpreadsheet_();

  var summary = [];
  Object.keys(SHEET).forEach(function (key) {
    var sheetName = SHEET[key];
    var headers = SHEET_HEADERS[sheetName];
    var sheet = ensureSheet_(ss, sheetName, headers);
    summary.push(sheetName + ': ' + sheet.getLastRow() + ' แถว (รวมหัวตาราง)');
  });

  seedWorkStations_(ss);
  seedSettings_(ss);
  seedFirstAdminUser_(ss);
  removeDefaultBlankSheet_(ss);

  Logger.log('ติดตั้งระบบสำเร็จ');
  Logger.log('Spreadsheet URL: ' + ss.getUrl());
  summary.forEach(function (line) { Logger.log(line); });

  return {
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    sheets: summary,
  };
}

/** seed สถานี Workflow ตั้งต้น — ใส่เฉพาะตอนชีตยังว่าง (แค่หัวตาราง) ไม่ทับของที่ Admin ปรับแก้ไปแล้ว */
function seedWorkStations_(ss) {
  var sheet = ss.getSheetByName(SHEET.WORK_STATIONS);
  if (sheet.getLastRow() > 1) return; // มีข้อมูลอยู่แล้ว ข้าม
  var headers = SHEET_HEADERS[SHEET.WORK_STATIONS];
  WORKSTATIONS_SEED.forEach(function (st) {
    appendRowByHeader_(sheet, headers, {
      station_key: st.key,
      station_order: st.order,
      station_name: st.name,
      org: st.org,
      standard_days: st.days,
      next_station_key: st.next,
      public_status: st.pub,
      receive_role: st.receiveRole,
      approve_role: st.approveRole,
      notify_method: st.notify,
      active: true,
    });
  });
}

/**
 * ย้ายชีต WorkStations จากชุดเดิมมาเป็น WORKSTATIONS_SEED ปัจจุบัน (กระบวนการจริงที่ตกลงกัน 2026-09-02)
 * รันด้วยตนเองจาก Apps Script Editor ครั้งเดียว — ล้างชีต WorkStations ทั้งหมดแล้วสร้างใหม่
 *
 * คำเตือน: งานที่มีอยู่แล้วในชีต Works ซึ่งอ้าง station_key ชุดเดิม (received/checking/propose/review/
 * approve/announce/closed) จะหาไม่เจอสถานีอีกต่อไปหลังรันฟังก์ชันนี้ (findStationByKey_/getStationsMap_
 * คืน null/undefined) ควรเคลียร์ข้อมูลทดสอบก่อน (clearSampleData()) หรือย้ายงานจริงด้วยตนเองก่อนรัน —
 * ฟังก์ชันนี้จะแค่เตือนใน Log ไม่ได้บล็อกการรัน (ผู้ดูแลระบบต้องตรวจสอบเอง)
 */
function migrateWorkStationsToRealProcess() {
  var ss = getSpreadsheet_();
  var existingWorks = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  if (existingWorks.length > 0) {
    Logger.log('คำเตือน: พบงานอยู่ในระบบ ' + existingWorks.length + ' รายการ — งานเหล่านี้อ้างอิง station_key ' +
      'ชุดเดิม ถ้าไม่ใช่ข้อมูลทดสอบที่เคลียร์ได้ ให้หยุดและตรวจสอบก่อน (สถานีเดิมจะหายไปหลังรันฟังก์ชันนี้)');
  }

  var sheet = ss.getSheetByName(SHEET.WORK_STATIONS);
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).clearContent();

  var headers = SHEET_HEADERS[SHEET.WORK_STATIONS];
  WORKSTATIONS_SEED.forEach(function (st) {
    appendRowByHeader_(sheet, headers, {
      station_key: st.key,
      station_order: st.order,
      station_name: st.name,
      org: st.org,
      standard_days: st.days,
      next_station_key: st.next,
      public_status: st.pub,
      receive_role: st.receiveRole,
      approve_role: st.approveRole,
      notify_method: st.notify,
      active: true,
    });
  });
  Logger.log('ตั้งค่าสถานี Workflow ใหม่ตามกระบวนการจริงเรียบร้อย (' + WORKSTATIONS_SEED.length + ' สถานี) — ' +
    'ตรวจสอบผลที่หน้า Admin > จัดการ Workflow');
}

/**
 * ย้าย role ในชีต Users จากชุดเดิม 4 แบบ (Admin/เจ้าหน้าที่รับเอกสาร/เจ้าหน้าที่ผู้รับผิดชอบ/ผู้ดูข้อมูลอย่างเดียว)
 * มาเป็น 2 แบบ (Admin/ผู้รับผิดชอบ) ตามโครงสร้างผู้ใช้งานใหม่ที่ตกลงกัน 2026-09-08 — บทบาทเดิมไม่เคยมีผลต่อ
 * สิทธิ์กดปุ่ม action จริง (อิงจาก organization เป็นหลัก, role มีผลแค่ Admin เท่านั้น) จึงรวมเหลือ role เดียวได้
 * โดยไม่กระทบการทำงาน — รันด้วยตนเองจาก Apps Script Editor ครั้งเดียว
 */
function migrateUserRolesToResponsible() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.USERS);
  var users = readSheetAsObjects_(sheet);
  var changed = 0;
  users.forEach(function (u) {
    if (u.role !== 'Admin' && u.role !== 'ผู้รับผิดชอบ') {
      updateUserRow_(ss, u.user_email, { role: 'ผู้รับผิดชอบ' });
      changed++;
    }
  });
  Logger.log('แก้ไข role ผู้ใช้งานเป็น "ผู้รับผิดชอบ" แล้ว ' + changed + ' บัญชี (จากทั้งหมด ' + users.length + ' บัญชี)');
}

/**
 * เคลียร์ข้อมูลงาน/ประวัติทั้งหมด เพื่อเริ่มลงทะเบียนงานจริงใหม่ตั้งแต่ต้น — ลบถาวร กู้คืนไม่ได้
 * ล้างเฉพาะ Works, StatusHistory, AuditLog, SearchLog — ไม่แตะ WorkStations (สถานี 7 ขั้นตอน),
 * Users (บัญชี Admin/ผู้รับผิดชอบ), Settings (ค่าตั้งค่าระบบ) ยังอยู่ครบเหมือนเดิม
 * รันด้วยตนเองจาก Apps Script Editor ครั้งเดียว
 */
function clearAllWorkData() {
  var ss = getSpreadsheet_();
  [SHEET.WORKS, SHEET.STATUS_HISTORY, SHEET.AUDIT_LOG, SHEET.SEARCH_LOG].forEach(function (sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    var lastRow = sheet.getLastRow();
    if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).clearContent();
  });
  setSetting_(ss, 'sample_data_seeded', 'false', 'เคลียร์ข้อมูลทั้งหมดแล้ว (clearAllWorkData) — seedSampleData() รันใหม่ได้ถ้าต้องการ');
  Logger.log('เคลียร์ Works/StatusHistory/AuditLog/SearchLog เรียบร้อย — เริ่มลงทะเบียนงานจริงใหม่ได้เลย ' +
    '(สถานี Workflow/ผู้ใช้งาน/Settings ยังอยู่เหมือนเดิม ไม่ถูกลบ)');
}

/**
 * สร้าง+seed ชีต WorkflowStates/WorkflowTransitions (โมเดล 24-state รองรับแตกสาย/วนกลับ, 2026-09-08)
 * แทนที่ชีต WorkStations เดิม (7 สถานีเส้นตรง) — ไม่ลบ WorkStations ทิ้ง (ห้ามลบข้อมูลเดิม) แค่เลิกใช้งาน
 * รันด้วยตนเองจาก Apps Script Editor ครั้งเดียว — ปลอดภัยรันซ้ำได้ (ข้ามถ้าชีตมีข้อมูลอยู่แล้ว)
 *
 * คำเตือน: งานที่มีอยู่แล้วในชีต Works ซึ่งอ้าง station_key ชุดเดิม (received/checking/... จาก
 * WORKSTATIONS_SEED) จะหาสถานีไม่เจอในระบบใหม่ (getStationsMap_ อ่านจาก WorkflowStates แล้ว) —
 * ควรเคลียร์ข้อมูลทดสอบก่อน (clearAllWorkData()) หรือย้ายงานจริงด้วยตนเองก่อนรัน ฟังก์ชันนี้แค่เตือนใน Log
 */
function migrateToWorkflowStates() {
  var ss = getSpreadsheet_();
  var existingWorks = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  if (existingWorks.length > 0) {
    Logger.log('คำเตือน: พบงานอยู่ในระบบ ' + existingWorks.length + ' รายการ — งานเหล่านี้อ้างอิง station_key ' +
      'ชุดเดิม (7 สถานี) ถ้าไม่ใช่ข้อมูลทดสอบที่เคลียร์ได้ ให้หยุดและตรวจสอบก่อน (สถานีเดิมจะหาไม่เจอในระบบใหม่)');
  }

  var statesSheet = ensureSheet_(ss, SHEET.WORKFLOW_STATES, SHEET_HEADERS[SHEET.WORKFLOW_STATES]);
  if (statesSheet.getLastRow() <= 1) {
    WORKFLOW_STATES_SEED.forEach(function (st) {
      appendRowByHeader_(statesSheet, SHEET_HEADERS[SHEET.WORKFLOW_STATES], {
        station_key: st.key, station_order: st.order, station_name: st.name, org: st.org,
        standard_days: st.days, public_status: st.pub, receive_role: '', approve_role: '', notify_method: '', active: true,
        public_hint: st.hint || '',
      });
    });
  } else {
    Logger.log('ชีต WorkflowStates มีข้อมูลอยู่แล้ว — ข้ามการ seed (ลบแถวเองแล้วรันใหม่ถ้าต้องการ reset)');
  }

  var transSheet = ensureSheet_(ss, SHEET.WORKFLOW_TRANSITIONS, SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS]);
  if (transSheet.getLastRow() <= 1) {
    WORKFLOW_TRANSITIONS_SEED.forEach(function (t) {
      appendRowByHeader_(transSheet, SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS], {
        // 2026-12-03 — requirement "WORKFLOW CONSOLIDATION": รองรับ t.active=false ของ seed entry ที่ถูกยุบ
        // (s8_1_s8_2..ฯลฯ) ตอน seed ชีตใหม่/ว่างเปล่า — entry เดิมที่ไม่มี field นี้เลยยัง default เป็น true
        // เหมือนเดิมทุกประการ (t.active !== false เป็น true เสมอเมื่อ t.active เป็น undefined)
        transition_id: t.id, from_state: t.from, to_state: t.to, button_label: t.label,
        requires_note: t.note, result_value: t.result, active: t.active !== false,
      });
    });
  } else {
    Logger.log('ชีต WorkflowTransitions มีข้อมูลอยู่แล้ว — ข้ามการ seed (ลบแถวเองแล้วรันใหม่ถ้าต้องการ reset)');
  }

  Logger.log('ตั้งค่า Workflow แบบ 24-state เรียบร้อย (' + WORKFLOW_STATES_SEED.length + ' state, ' +
    WORKFLOW_TRANSITIONS_SEED.length + ' เส้นทาง) — ตรวจสอบผลที่หน้า Admin > จัดการ Workflow');
}

/**
 * 2026-12-03 — requirement "WORKFLOW CONSOLIDATION — Single-row Main Steps 4-7" PART K3 (ผู้ใช้อนุมัติแล้วผ่าน
 * AskUserQuestion: "เปลี่ยน Transition จริง (s8_1→s8_5 ตรง)" / "เปลี่ยน Transition จริง (s8_6→s9_4 ตรง)" /
 * "ประกาศว่าเสร็จแล้วทันที (ระบบกันประสานแทน)" สำหรับงานที่ค้างอยู่ internal state เดิม) — แก้ Live Sheet จริง
 * (ไม่ใช่แค่ seed ที่ Constants.gs ซึ่งมีผลกับชีตใหม่ว่างเปล่าเท่านั้น) รันด้วยตนเองจาก Apps Script Editor ครั้งเดียว
 * ปลอดภัยรันซ้ำได้ (idempotent ทุกขั้นตอน):
 *
 * 1) เพิ่ม transition ใหม่ s8_1_s8_5/s8_6_s9_4 เข้าชีต WorkflowTransitions จริง (ข้ามถ้ามีอยู่แล้ว)
 * 2) ปิด active ของ transition เดิม 8 เส้นทางที่ถูกยุบ (s8_1_s8_2..s8_4_s8_5, s8_6_s9_1..s9_3_s9_4) — ไม่ลบแถวทิ้ง
 *    (เผื่อ Admin > จัดการ Workflow อ้างถึง/งานเก่าตรวจสอบย้อนหลัง — ตามธรรมเนียมโปรเจกต์ "ไม่ลบ แค่เลิกใช้")
 * 3) งานที่ current_station_key ค้างอยู่ใน internal state เดิมที่ถูกยุบ (s8_2/s8_3/s8_4 -> เลื่อนไป s8_5,
 *    s9_1/s9_2/s9_3 -> เลื่อนไป s9_4) — เขียน StatusHistory ใหม่บอกตรงๆ ว่าเป็นการปรับโครงสร้าง Workflow ตาม
 *    นโยบายใหม่ (ไม่ใช่เหตุการณ์จริงของหน่วยงานที่เกิดขึ้นเอง — ข้อ K4 "ห้ามสร้างเหตุการณ์ย้อนหลังปลอม" ป้องกันด้วย
 *    การบอกความจริงตรงๆ ใน note ว่านี่คือการย้ายโดยระบบ ไม่ใช่แสร้งว่าหน่วยงานทำสิ่งที่ไม่ได้ทำจริง)
 */
function migrateConsolidateWorkflowSteps4And6() {
  var ss = getSpreadsheet_();
  var transSheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  var transitions = readSheetAsObjects_(transSheet);
  var byId = {};
  transitions.forEach(function (t) { byId[t.transition_id] = t; });

  // label ต้องตรงกับ WORKFLOW_TRANSITIONS_SEED (Constants.gs) เป๊ะ — อธิบายเหตุการณ์ที่ทำให้มาถึงปลายทาง ไม่ใช่
  // เหตุการณ์ของสถานีต้นทาง (ดูคอมเมนต์เต็มที่ Constants.gs)
  var newOnes = [
    { id: 's8_1_s8_5', from: 's8_1', to: 's8_5', label: 'ส่งเอกสารแก้ไขกลับ สนง เขต แล้ว' },
    { id: 's8_6_s9_4', from: 's8_6', to: 's9_4', label: 'สรุปผลแล้ว → แจ้ง สนง เขต (รอบ 2)' },
  ];
  var added = [];
  newOnes.forEach(function (t) {
    if (byId[t.id]) return;
    appendRowByHeader_(transSheet, SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS], {
      transition_id: t.id, from_state: t.from, to_state: t.to, button_label: t.label,
      requires_note: false, result_value: '', active: true,
    });
    added.push(t.id);
  });

  var toDeactivate = ['s8_1_s8_2', 's8_2_s8_3', 's8_3_s8_4', 's8_4_s8_5',
    's8_6_s9_1', 's9_1_s9_2', 's9_2_s9_3', 's9_3_s9_4'];
  var deactivated = [];
  toDeactivate.forEach(function (id) {
    if (!byId[id] || byId[id].active === false) return;
    updateSheetRowByKey_(transSheet, 'transition_id', id, { active: false });
    deactivated.push(id);
  });

  var stationsMap = getStationsMap_(ss);
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var jumpMap = { s8_2: 's8_5', s8_3: 's8_5', s8_4: 's8_5', s9_1: 's9_4', s9_2: 's9_4', s9_3: 's9_4' };
  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var migrated = [];
  works.forEach(function (w) {
    var targetKey = jumpMap[w.current_station_key];
    if (!targetKey) return;
    var targetState = stationsMap[targetKey];
    if (!targetState) return;
    var oldStationKey = w.current_station_key;
    var newOwnerOrg = resolveResponsibleOrg_(targetState, w);
    var nowTs = now_();
    updateWorkRow_(ss, w.work_id, {
      current_station_key: targetState.station_key, current_status_public: targetState.public_status,
      handoff_pending: false, current_owner_org: newOwnerOrg,
      current_handler_name: 'ระบบ (ปรับโครงสร้าง Workflow)', next_step_text: targetState.public_hint || '',
    });
    appendRowByHeader_(historySheet, SHEET_HEADERS[SHEET.STATUS_HISTORY], {
      history_id: Utilities.getUuid(), work_id: w.work_id, tracking_no: w.tracking_no,
      action: 'workflow_consolidation_migration', from_station: oldStationKey, to_station: targetState.station_key,
      from_org: w.current_owner_org, to_org: newOwnerOrg,
      action_by: 'system_migration', action_by_org: '', action_date: nowTs,
      note: 'ปรับโครงสร้าง Workflow ตามนโยบายใหม่ (รวมขั้นตอนย่อยเดิมเป็นขั้นตอนเดียว) — ไม่ใช่เหตุการณ์จริงที่หน่วยงาน' +
        'ดำเนินการเอง ย้ายจาก ' + oldStationKey + ' ไปยัง ' + targetState.station_key + ' โดยระบบตามที่ได้รับอนุมัติ',
      revision_reasons: '', revision_due_date: '', attachment_url: '', created_at: nowTs, book_no: '',
    });
    migrated.push(w.tracking_no + ' (' + w.work_id + '): ' + oldStationKey + ' -> ' + targetState.station_key);
  });

  Logger.log('เพิ่ม transition ใหม่: ' + (added.length ? added.join(', ') : '(ไม่มี — มีอยู่แล้ว)'));
  Logger.log('ปิด active transition เดิม: ' + (deactivated.length ? deactivated.join(', ') : '(ไม่มี — ปิดอยู่แล้ว)'));
  Logger.log('ย้ายงานที่ค้างอยู่ internal state เดิม ' + migrated.length + ' รายการ:');
  migrated.forEach(function (m) { Logger.log('  ' + m); });
  Logger.log('=== เสร็จสิ้น migrateConsolidateWorkflowSteps4And6() ===');
}

/**
 * 2026-12-15 — BUG FIX "แยกการบันทึกขั้นตอนที่ 7 และขั้นตอนที่ 8": เพิ่ม state s9_4_1/s9_4_2 และเส้นทาง
 * s9_4 -> s9_4_1/s9_4_2 -> s10 ในชีตจริง แล้วปิด (ไม่ลบ) s9_4_s10_pass/s9_4_s10_fail เดิม
 * อ่านค่าจาก WORKFLOW_STATES_SEED/WORKFLOW_TRANSITIONS_SEED ตรงๆ ไม่เขียนซ้ำ ไม่แตะชีต Works/StatusHistory เลย
 * (งานที่จบรอบ 2 ไปแล้วคงสถานะเดิมตามที่ผู้ใช้ยืนยัน) รันซ้ำได้ ต้อง deploy โค้ดรอบนี้ก่อนรัน
 */
function migrateSeparateSecondRoundResultStep() {
  var ss = getSpreadsheet_();
  var statesSheet = ss.getSheetByName(SHEET.WORKFLOW_STATES);
  var transSheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  var haveState = {}, haveTrans = {};
  readSheetAsObjects_(statesSheet).forEach(function (s) { haveState[s.station_key] = true; });
  readSheetAsObjects_(transSheet).forEach(function (t) { haveTrans[t.transition_id] = true; });
  if (haveTrans.s9_4_s10) {
    Logger.log('ข้าม — ใช้ขั้นตอนที่ 7 แบบไม่เลือกผลแล้ว (migrateSimplifyStep7) ไม่ต้องรันฟังก์ชันนี้อีก');
    return;
  }

  var added = [];
  WORKFLOW_STATES_SEED.forEach(function (st) {
    if (['s9_4_1', 's9_4_2'].indexOf(st.key) === -1 || haveState[st.key]) return;
    appendRowByHeader_(statesSheet, SHEET_HEADERS[SHEET.WORKFLOW_STATES], {
      station_key: st.key, station_order: st.order, station_name: st.name, org: st.org,
      standard_days: st.days, public_status: st.pub, receive_role: '', approve_role: '', notify_method: '', active: true,
      public_hint: st.hint || '',
    });
    added.push('state ' + st.key);
  });
  WORKFLOW_TRANSITIONS_SEED.forEach(function (t) {
    if (['s9_4_s9_4_1', 's9_4_s9_4_2', 's9_4_1_s10', 's9_4_2_s10'].indexOf(t.id) === -1 || haveTrans[t.id]) return;
    appendRowByHeader_(transSheet, SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS], {
      transition_id: t.id, from_state: t.from, to_state: t.to, button_label: t.label,
      requires_note: t.note, result_value: t.result, active: true,
    });
    added.push('transition ' + t.id);
  });
  // ปิดเส้นทางเดิมหลังเพิ่มของใหม่ครบแล้วเท่านั้น กันช่วงที่ s9_4 ไม่มีทางออกถ้าฟังก์ชันหยุดกลางคัน
  ['s9_4_s10_pass', 's9_4_s10_fail'].forEach(function (id) {
    if (haveTrans[id]) updateSheetRowByKey_(transSheet, 'transition_id', id, { active: false });
  });

  // อ่านกลับจากชีตจริงเพื่อยืนยันผล
  SpreadsheetApp.flush();
  var activeIds = readSheetAsObjects_(transSheet).filter(function (t) {
    return t.active && ['s9_4', 's9_4_1', 's9_4_2'].indexOf(t.from_state) !== -1;
  }).map(function (t) { return t.transition_id; });
  Logger.log('เพิ่ม: ' + (added.length ? added.join(', ') : '(ไม่มี — มีอยู่แล้ว)'));
  Logger.log('เส้นทางที่เปิดใช้จาก s9_4/s9_4_1/s9_4_2 (ต้องมี 4): ' + activeIds.join(', '));
  Logger.log('=== ' + (activeIds.length === 4 ? 'สำเร็จ' : 'ผิดปกติ — ส่ง log นี้ให้ผู้พัฒนาตรวจ') + ' ===');
}

/**
 * 2026-12-15 — requirement "Simplify Workflow Step 7": ขั้นตอนที่ 7 บันทึกแค่วันที่+เลขหนังสือ ไม่เลือกผลรอบ 2
 * 1) เพิ่มเส้นทาง s9_4_s10 (ไม่มีผล)  2) ปิด (ไม่ลบ) เส้นทางที่บังคับเลือกผล  3) เปลี่ยนผู้รับผิดชอบ s9_4 เป็น สนง เขต
 * ให้บันทึกขั้นตอนที่ 8 ต่อได้ และอัปเดต current_owner_org ของงานที่อยู่ s9_4 ให้ตรงกัน
 * ไม่แตะ evaluation_result/evaluation_result_round2/StatusHistory เลย รันซ้ำได้ ต้อง deploy โค้ดรอบนี้ก่อนรัน
 */
function migrateSimplifyStep7() {
  var ss = getSpreadsheet_();
  var statesSheet = ss.getSheetByName(SHEET.WORKFLOW_STATES);
  var transSheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  var seedTrans = WORKFLOW_TRANSITIONS_SEED.filter(function (t) { return t.id === 's9_4_s10'; })[0];
  var newOrg = WORKFLOW_STATES_SEED.filter(function (s) { return s.key === 's9_4'; })[0].org;

  var haveTrans = {};
  readSheetAsObjects_(transSheet).forEach(function (t) { haveTrans[t.transition_id] = true; });
  if (!haveTrans.s9_4_s10) {
    appendRowByHeader_(transSheet, SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS], {
      transition_id: seedTrans.id, from_state: seedTrans.from, to_state: seedTrans.to, button_label: seedTrans.label,
      requires_note: seedTrans.note, result_value: seedTrans.result, active: true,
    });
  }
  ['s9_4_s9_4_1', 's9_4_s9_4_2', 's9_4_s10_pass', 's9_4_s10_fail'].forEach(function (id) {
    if (haveTrans[id]) updateSheetRowByKey_(transSheet, 'transition_id', id, { active: false });
  });
  updateSheetRowByKey_(statesSheet, 'station_key', 's9_4', { org: newOrg });

  readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS)).forEach(function (w) {
    if (w.current_station_key !== 's9_4' || w.current_owner_org === newOrg) return;
    updateSheetRowByKey_(ss.getSheetByName(SHEET.WORKS), 'work_id', w.work_id, { current_owner_org: newOrg });
    Logger.log('ผู้รับผิดชอบงาน ' + w.tracking_no + ': ' + w.current_owner_org + ' -> ' + newOrg);
  });

  // อ่านกลับจากชีตจริงเพื่อยืนยันผล
  SpreadsheetApp.flush();
  var activeIds = readSheetAsObjects_(transSheet).filter(function (t) { return t.active && t.from_state === 's9_4'; })
    .map(function (t) { return t.transition_id; });
  var org = getStationsMap_(ss)['s9_4'].org;
  var ok = activeIds.join() === 's9_4_s10' && org === newOrg;
  Logger.log('เส้นทางที่เปิดใช้จาก s9_4 (ต้องมีแค่ s9_4_s10): ' + activeIds.join(', ') + ' | ผู้รับผิดชอบ: ' + org);
  Logger.log('=== ' + (ok ? 'สำเร็จ' : 'ผิดปกติ — ส่ง log นี้ให้ผู้พัฒนาตรวจ') + ' ===');
}

/**
 * ตั้งค่า Settings.web_app_base_url ให้อัตโนมัติจาก URL ของ Web App ที่ deploy อยู่ตอนนี้ (ScriptApp.getService().getUrl())
 * แก้ปัญหา QR ไม่มี URL เต็ม (กล้องอ่านได้แค่ "t=XXXXXXXX" เป็นข้อความค้นหา ไม่ใช่ลิงก์) — รันครั้งเดียวจาก Editor
 * หลังรันแล้ว QR เก่าที่พิมพ์ไปแล้วยังผิดอยู่ (qr_token เดิมไม่เปลี่ยน) ต้องพิมพ์ใหม่ทีละใบ (ปุ่ม "พิมพ์ QR ใหม่")
 */
function fixWebAppBaseUrl() {
  var ss = getSpreadsheet_();
  var url = getWebAppUrl_();
  if (!url) {
    Logger.log('หา URL ของ Web App ไม่เจอ (ScriptApp.getService().getUrl() คืนค่าว่าง) — ต้อง Deploy เป็น Web App ก่อนอย่างน้อย 1 ครั้ง');
    return;
  }
  setSetting_(ss, 'web_app_base_url', url, 'URL ของ Web App หลัง Deploy ครั้งแรก — ใช้สร้างลิงก์ QR Code');
  Logger.log('ตั้งค่า web_app_base_url = ' + url + ' เรียบร้อย — QR ใหม่จะมีลิงก์ครบถ้วน ' +
    'QR เก่าที่พิมพ์ไปแล้วต้องเปิดงานนั้นแล้วกด "พิมพ์ QR ใหม่" ทีละใบ');
}

/**
 * READ-ONLY diagnostic สำหรับ migration — list installed triggers + ชื่อ key ของ Script Properties
 * (ไม่ log ค่า secret) ไว้เทียบ Project เดิม vs Project ใหม่ตอน migration. รันจาก Editor แล้วดูผลที่ View > Logs.
 */
function listMigrationInventory() {
  var triggers = ScriptApp.getProjectTriggers();
  Logger.log('--- INSTALLED TRIGGERS (' + triggers.length + ') ---');
  triggers.forEach(function (t) {
    Logger.log('function=' + t.getHandlerFunction() +
      ' eventType=' + t.getEventType() +
      ' triggerSource=' + t.getTriggerSource() +
      ' uniqueId=' + t.getUniqueId());
  });

  var keys = PropertiesService.getScriptProperties().getKeys();
  Logger.log('--- SCRIPT PROPERTY KEYS (' + keys.length + ') ---');
  Logger.log(keys.join(', '));

  Logger.log('--- WEB APP URL (current deployment) ---');
  Logger.log(ScriptApp.getService().getUrl() || '(ว่าง — ยังไม่ deploy เป็น Web App)');
}

/**
 * แก้ไข station_order + public_hint ของชีต WorkflowStates ที่มีอยู่แล้วให้ตรงกับ WORKFLOW_STATES_SEED ปัจจุบัน —
 * (1) station_order เป็นเลขลำดับย่อยแบบทศนิยม เช่น "3.1"/"8.4" แทนเลขเต็มซ้ำกัน (2026-09-08 รอบแรก)
 * (2) public_hint ข้อความ "สิ่งที่ต้องดำเนินการ" ต่อ state ที่หน้าตรวจสอบสถานะสาธารณะใช้แสดง (2026-09-08 รอบสอง)
 * แก้เฉพาะ 2 คอลัมน์นี้ทีละแถวด้วย station_key เดิม ไม่แตะคอลัมน์อื่น/ไม่กระทบ Works หรือ StatusHistory
 * ปลอดภัยรันซ้ำได้ — รันครั้งเดียวจาก Editor (จำเป็นเฉพาะกรณีเคยรัน migrateToWorkflowStates() ไปแล้วก่อนแก้ไขนี้)
 */
function fixWorkflowStateOrders() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.WORKFLOW_STATES);
  if (!sheet) {
    Logger.log('ไม่พบชีต WorkflowStates — ยังไม่เคยรัน migrateToWorkflowStates() ไม่ต้องรันฟังก์ชันนี้ (seed ใหม่ถูกต้องอยู่แล้ว)');
    return;
  }
  var byKey = {};
  WORKFLOW_STATES_SEED.forEach(function (st) { byKey[st.key] = st; });

  // เขียนทับทุกแถวเสมอ (ไม่เช็คว่าค่าตรงกันแล้วข้าม) เพราะถึงค่าตัวเลขจะตรงกันแล้ว (เช่น 7 vs "7") เซลล์เดิม
  // อาจยังเป็น Number อยู่ ไม่ใช่ Text ตามที่ต้องการ — บังคับเขียนใหม่ทุกครั้งให้ชัวร์ว่าเป็น string จริง
  var updated = 0;
  var existing = readSheetAsObjects_(sheet);
  existing.forEach(function (row) {
    var st = byKey[row.station_key];
    if (st) {
      updateWorkStationRow_(ss, row.station_key, { station_order: st.order, public_hint: st.hint || '' });
      updated++;
    }
  });
  Logger.log('แก้ไข station_order/public_hint เรียบร้อย ' + updated + ' แถว (จากทั้งหมด ' + existing.length + ' state) — ' +
    'ตรวจสอบผลที่หน้า Admin > จัดการ Workflow');
}

/** seed ค่าตั้งต้นของ Settings — เติมเฉพาะ key ที่ยังไม่มี (ไม่ทับค่าที่ Admin ตั้งไปแล้ว) */
function seedSettings_(ss) {
  var sheet = ss.getSheetByName(SHEET.SETTINGS);
  var existing = readSheetAsObjects_(sheet);
  var existingKeys = {};
  existing.forEach(function (row) { existingKeys[row.setting_key] = true; });

  var headers = SHEET_HEADERS[SHEET.SETTINGS];
  getSettingsSeed_().forEach(function (rowArr) {
    var key = rowArr[0];
    if (existingKeys[key]) return;
    appendRowByHeader_(sheet, headers, {
      setting_key: key,
      setting_value: rowArr[1],
      description: rowArr[2],
      updated_at: now_(),
    });
  });
}

/** ผู้ติดตั้งระบบกลายเป็น Admin คนแรกโดยอัตโนมัติ — ถ้า Users ว่างอยู่เท่านั้น กันทับสิทธิ์ที่ตั้งไปแล้ว */
function seedFirstAdminUser_(ss) {
  var sheet = ss.getSheetByName(SHEET.USERS);
  if (sheet.getLastRow() > 1) return; // มีผู้ใช้อยู่แล้ว ข้าม
  var email = Session.getEffectiveUser().getEmail();
  if (!email) {
    Logger.log('คำเตือน: ไม่พบอีเมลผู้ติดตั้ง — ข้ามการสร้าง Admin คนแรก กรุณาเพิ่มแถวในชีต Users ด้วยตนเอง');
    return;
  }
  var orgName = getSettingValue_(ss, 'org_name') || 'สำนักงานเขตสุขภาพที่ 11';
  appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.USERS], {
    user_email: email,
    display_name: email.split('@')[0],
    role: 'Admin',
    organization: orgName,
    active: true,
  });
  Logger.log('เพิ่ม ' + email + ' เป็น Admin คนแรกแล้ว — แก้ไข display_name ในชีต Users ได้ภายหลัง');
}

/**
 * Spreadsheet ที่สร้างใหม่มักมีชีตว่างติดมาด้วย 1 แผ่น (ชื่อขึ้นกับภาษาบัญชี Google ของผู้ติดตั้ง เช่น
 * "Sheet1" ในบัญชีอังกฤษ, "ชีต1" ในบัญชีไทย — ห้าม hardcode ชื่อ) ลบทิ้งเฉพาะชีตที่ไม่ใช่ชีตของระบบเราและว่างจริง
 */
function removeDefaultBlankSheet_(ss) {
  var ourSheetNames = {};
  Object.keys(SHEET).forEach(function (key) { ourSheetNames[SHEET[key]] = true; });

  ss.getSheets().forEach(function (sheet) {
    if (ourSheetNames[sheet.getName()]) return;
    var isEmpty = sheet.getLastRow() === 0 && sheet.getLastColumn() === 0;
    if (isEmpty && ss.getSheets().length > 1) ss.deleteSheet(sheet);
  });
}

/**
 * Migration รวม 2026-09-15 — ลดฟิลด์ลงทะเบียน + ตำแหน่ง/ข้อมูลแพทย์แบบ Master Data + เพิ่มขั้นตอน "ส่งต่อผู้ว่า"
 * ที่ตกหล่นตอนสร้าง WORKFLOW_STATES_SEED ชุดแรก — รันด้วยตนเองจาก Apps Script Editor ครั้งเดียวบนชีตจริง
 * ปลอดภัยรันซ้ำได้ (idempotent ทุกขั้นย่อย) รวม 3 ส่วนย่อยไว้ในฟังก์ชันเดียวให้รันจบในคลิกเดียว
 */
function migratePart10Updates() {
  migrateAddWorksColumns_();
  migrateAddMasterDataSheets_();
  seedSettings_(getSpreadsheet_()); // idempotent — เติมเฉพาะ key ที่ยังไม่มี เช่น district11_provinces ที่เพิ่มรอบ 2
  Logger.log('migratePart10Updates() เสร็จสมบูรณ์ — ตรวจสอบผลที่ชีต Works (คอลัมน์ท้ายสุด), ' +
    'MasterPositions/MasterSpecialties, และ Settings (district11_provinces)');
}

/**
 * แก้ชื่อสาขา "โสต ศอ นาสิก" (เดาไว้ก่อนเจอไฟล์คณะกรรมการจริง) เป็น "โสต นาสิก ลาริงซ์วิทยา" (ตรงกับ
 * 1อวช140969.xlsx จริง) ในชีต MasterSpecialties — จำเป็นสำหรับ auto-suggest คณะกรรมการตอนลงทะเบียน (2026-09-21)
 * ให้จับคู่ "ด้าน/สาขา" กับ ChairMaster.specialty ได้ตรงเป๊ะ รันเองจาก Editor ครั้งเดียว ปลอดภัยรันซ้ำได้
 */
function migrateFixDoctorSpecialtyName() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.MASTER_SPECIALTIES);
  if (!sheet) { Logger.log('ยังไม่มีชีต MasterSpecialties — รัน migratePart10Updates() ก่อน'); return; }
  var row = readSheetAsObjects_(sheet).filter(function (r) {
    return r.position_code === 'DOCTOR' && r.specialty_name === 'โสต ศอ นาสิก';
  })[0];
  if (!row) { Logger.log('ไม่พบแถว "โสต ศอ นาสิก" ของ DOCTOR — อาจแก้ไปแล้ว หรือยังไม่เคย seed'); return; }
  updateSheetRowByKey_(sheet, 'specialty_code', row.specialty_code, { specialty_name: 'โสต นาสิก ลาริงซ์วิทยา' });
  Logger.log('แก้ไขชื่อสาขาเรียบร้อย: "โสต ศอ นาสิก" -> "โสต นาสิก ลาริงซ์วิทยา" (specialty_code=' + row.specialty_code + ')');
}

/**
 * รวมสาขาของ 3 ตำแหน่ง (PUBLIC_HEALTH/MED_TECH/PHYSIOTHERAPIST) ให้เหลือ "บริการทางวิชาการ" ค่าเดียว ตาม
 * requirement ล่าสุด (2026-11-02 — ห้ามแสดง dropdown สาขาถ้าตำแหน่งมีสาขาเดียว, renderRegisterFormBody_/
 * REG_DYNAMIC_SCRIPT_, Views.gs) seed ใหม่ (getMasterSpecialtiesSeed_, Constants.gs) แก้ไว้แล้วสำหรับการ
 * ติดตั้งใหม่ แต่ชีต MasterSpecialties ที่มีข้อมูลอยู่แล้ว (production) ต้องรันฟังก์ชันนี้ 1 ครั้งเพื่อแก้ข้อมูล
 * จริงให้ตรงกัน — ไม่ลบแถวทิ้ง (เผื่อมีการอ้างอิง specialty_code เดิมที่อื่น) แค่ active=false แถวที่ไม่ใช้แล้ว
 * + เปลี่ยนชื่อ/เปิดใช้งานแถวที่เหลือให้เป็น "บริการทางวิชาการ" ปลอดภัยรันซ้ำได้ (idempotent)
 * ไม่แก้ Works ที่เคยบันทึก specialty เดิมไว้แล้ว (เช่น "นักวิชาการสาธารณสุข"/"นักเทคนิคการแพทย์"/
 * "นักกายภาพบำบัด") — เป็นข้อมูลประวัติ ไม่ถูกเขียนทับย้อนหลัง ตาม requirement ข้อ "ห้าม overwrite database
 * ทันทีเพียงเพราะเปิดหน้า Edit" (ค่าจะเปลี่ยนเฉพาะถ้าผู้ใช้กด Save ฟอร์มนั้นใหม่เท่านั้น)
 */
function migrateUnifySpecialtyMapping1102() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.MASTER_SPECIALTIES);
  if (!sheet) { Logger.log('ยังไม่มีชีต MasterSpecialties — รัน migratePart10Updates() ก่อน'); return; }
  var allRows = readSheetAsObjects_(sheet);
  var targetSpecialty = 'บริการทางวิชาการ';
  var log = [];

  ['PUBLIC_HEALTH', 'MED_TECH', 'PHYSIOTHERAPIST'].forEach(function (posCode) {
    var posRows = allRows.filter(function (r) { return r.position_code === posCode; });
    var keep = posRows.filter(function (r) { return r.specialty_name === targetSpecialty; })[0];

    if (!keep) {
      // ยังไม่มีแถว "บริการทางวิชาการ" ของตำแหน่งนี้ — แก้แถว active ตัวแรก (หรือแถวแรกสุด ถ้าไม่มีแถว active
      // เลย) ให้เป็นค่านี้แทน ถ้าไม่มีแถวเลยสักตัว ให้เพิ่มใหม่
      var first = posRows.filter(function (r) { return r.active; })[0] || posRows[0];
      if (first) {
        var oldName = first.specialty_name;
        updateSheetRowByKey_(sheet, 'specialty_code', first.specialty_code, { specialty_name: targetSpecialty, active: true });
        log.push(posCode + ': แก้ "' + oldName + '" -> "' + targetSpecialty + '" (specialty_code=' + first.specialty_code + ')');
        keep = first;
      } else {
        var newCode = posCode.toLowerCase() + '_1';
        appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.MASTER_SPECIALTIES], {
          specialty_code: newCode, specialty_name: targetSpecialty, position_code: posCode, active: true, sort_order: 1,
        });
        log.push(posCode + ': ยังไม่มีแถวเลย — เพิ่มใหม่ "' + targetSpecialty + '" (specialty_code=' + newCode + ')');
        keep = { specialty_code: newCode };
      }
    }

    // ปิดใช้งานแถวอื่นที่เหลือของตำแหน่งนี้ทั้งหมด (ยังไม่ลบทิ้ง) ให้เหลือ active จริงแค่ "บริการทางวิชาการ" ตัวเดียว
    posRows.forEach(function (r) {
      if (r.specialty_code !== keep.specialty_code && r.active) {
        updateSheetRowByKey_(sheet, 'specialty_code', r.specialty_code, { active: false });
        log.push(posCode + ': ปิดใช้งาน "' + r.specialty_name + '" (specialty_code=' + r.specialty_code + ')');
      }
    });
  });

  Logger.log(log.length ? log.join('\n') : 'ไม่มีอะไรต้องแก้ (ตรงกับ mapping ล่าสุดอยู่แล้วทุกตำแหน่ง)');
}

/**
 * เติม header คอลัมน์ที่ขาดต่อท้ายชีต Works จริง — เทียบ header แถวจริงกับ SHEET_HEADERS[SHEET.WORKS] ปัจจุบัน
 * ทั้งหมด (ไม่ hardcode รายชื่อคอลัมน์ทีละรอบอีกต่อไป 2026-09-16 — เพิ่มฟิลด์ใหม่ที่ Constants.gs แล้วรันฟังก์ชัน
 * นี้ซ้ำได้เลย จะเติมเฉพาะส่วนที่ขาดให้อัตโนมัติ) ต้องทำก่อนใช้ registerNewWork_/renderRegisterFormBody_/
 * migrateLegacyRegistrations() เวอร์ชันล่าสุดเสมอ ไม่งั้นข้อมูลเขียนเหลื่อมคอลัมน์
 */
function migrateAddWorksColumns_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.WORKS);
  var lastCol = sheet.getLastColumn();
  var liveHeadersRaw = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  // 2026-10-06 แก้บั๊กจริงที่เจอ: ห้ามใช้ sheet.getLastColumn() เป็นตำแหน่งเพิ่ม header ตรงๆ เพราะมันนับรวม
  // คอลัมน์ที่ "แถวข้อมูล" ยาวไปถึง ไม่ใช่แค่แถว header จริง — ถ้ามีใครเขียนแถวข้อมูลด้วยคอลัมน์ใหม่ (ตาม
  // SHEET_HEADERS ในโค้ด) ก่อนรัน migrate นี้ (เช่น เผลอรัน createOwnerLoginSmokeTestRecord() ก่อน
  // migrateOwnerLoginFeature()) lastCol จะยาวเกิน header จริง ทำให้ header ใหม่ถูกเพิ่มผิดตำแหน่ง (เหลื่อม
  // ขวาไป 1+ คอลัมน์ เกิดช่องว่างไม่มีชื่อแทรกกลาง ข้อมูลที่เขียนไว้ก่อนหน้ากลาย "อ่านไม่เจอ") — ตัด cell ว่าง
  // ท้ายแถว header ออกก่อนเสมอ ใช้ความยาว header จริงเป็นตำแหน่งเพิ่มแทน (ถ้าเจอปัญหานี้ไปแล้วให้รัน
  // repairWorksGhostColumns() ซ่อมก่อน แล้วค่อยรันฟังก์ชันนี้ใหม่)
  var realHeaderLen = liveHeadersRaw.length;
  while (realHeaderLen > 0 && !liveHeadersRaw[realHeaderLen - 1]) realHeaderLen--;
  var liveHeaders = liveHeadersRaw.slice(0, realHeaderLen);
  var newCols = SHEET_HEADERS[SHEET.WORKS].filter(function (h) { return liveHeaders.indexOf(h) === -1; });
  if (!newCols.length) {
    Logger.log('ชีต Works มีคอลัมน์ครบตาม SHEET_HEADERS ปัจจุบันแล้ว — ข้าม');
    return;
  }
  sheet.getRange(1, realHeaderLen + 1, 1, newCols.length).setValues([newCols]);
  sheet.getRange(1, realHeaderLen + 1, 1, newCols.length).setFontWeight('bold');
  Logger.log('เพิ่มคอลัมน์ใหม่ในชีต Works: ' + newCols.join(', ') + ' (ที่ตำแหน่งคอลัมน์ ' + (realHeaderLen + 1) + ')');
}

/** 2026-12-09 — migrateAddWorksColumns_() มี _ ท้ายชื่อ (ไม่โผล่ใน dropdown "เลือกฟังก์ชันที่เรียกใช้" ของ Apps
 *  Script Editor ตามธรรมเนียม _ ท้าย = internal ของโปรเจกต์นี้) เพิ่ม wrapper ไม่มี _ นี้ไว้ให้ผู้ใช้รันตรงจาก
 *  Editor ได้ (เช่น ตอนต้องเพิ่มคอลัมน์ evaluation_result_round2 ให้ชีต Works จริง) ไม่เปลี่ยนพฤติกรรมฟังก์ชันเดิม
 *  แม้แต่บรรทัดเดียว แค่เป็นทางเข้าเพิ่ม */
function runAddWorksColumns() {
  migrateAddWorksColumns_();
}

/**
 * 2026-11-19 — เหมือน migrateAddWorksColumns_ เป๊ะ (เทียบ header จริงกับ SHEET_HEADERS ปัจจุบัน เติมเฉพาะส่วน
 * ที่ขาด) แต่ใช้กับชีต StatusHistory แทน — ต้องรันก่อนใช้งาน field "เลขหนังสือ" ใหม่ (book_no คอลัมน์ใหม่,
 * requirement "มาตรฐานตารางขั้นตอน") ไม่งั้น appendRowByHeader_/updateSheetRowByKey_ เขียนคอลัมน์นี้ไม่ได้จริง
 * (header ไม่มีในชีต) idempotent รันซ้ำได้ ไม่มี underscore ต่อท้าย — ขึ้น dropdown "เรียกใช้ฟังก์ชัน" ได้ตรงๆ
 */
function migrateAddStatusHistoryBookNoColumn() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var lastCol = sheet.getLastColumn();
  var liveHeadersRaw = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var realHeaderLen = liveHeadersRaw.length;
  while (realHeaderLen > 0 && !liveHeadersRaw[realHeaderLen - 1]) realHeaderLen--;
  var liveHeaders = liveHeadersRaw.slice(0, realHeaderLen);
  var newCols = SHEET_HEADERS[SHEET.STATUS_HISTORY].filter(function (h) { return liveHeaders.indexOf(h) === -1; });
  if (!newCols.length) {
    Logger.log('ชีต StatusHistory มีคอลัมน์ครบตาม SHEET_HEADERS ปัจจุบันแล้ว — ข้าม');
    return;
  }
  sheet.getRange(1, realHeaderLen + 1, 1, newCols.length).setValues([newCols]);
  sheet.getRange(1, realHeaderLen + 1, 1, newCols.length).setFontWeight('bold');
  Logger.log('=== migrateAddStatusHistoryBookNoColumn เสร็จ — เพิ่มคอลัมน์ใหม่ในชีต StatusHistory: ' + newCols.join(', ') + ' (ที่ตำแหน่งคอลัมน์ ' + (realHeaderLen + 1) + ') ===');
}

/** action_by marker สำหรับ transition ที่เขียนโดย migration (ไม่ใช่เจ้าหน้าที่กดจริง) — แยกจาก
 *  LEGACY_IMPORT_MARKER_ (LegacyMigration.gs, ใช้กับงานนำเข้าจากระบบเดิม) เพราะความหมายคนละอย่าง: งานนี้ลงทะเบียน
 *  ในระบบปัจจุบันแล้วจริง แค่ "ค้าง" ที่ station แรกเพราะ bug (ดู migrateAutoAdvanceStuckFirstStationWorks ด้านล่าง) */
var MIGRATION_SYSTEM_MARKER_ = 'auto-advance-migration@system';

/**
 * 2026-11-25 — แก้ regression "กด update ข้อมูลไม่ได้ ปุ่มจาง/เทาตลอด" ยืนยัน root cause แล้วด้วย
 * logStuckAtFirstStationDiagnosis (Actions.gs, รัน 25/11/2569): งานที่ลงทะเบียน "ก่อน" deploy @22 (วันที่แก้
 * s1_s2 auto-advance ตอนลงทะเบียน) ยังค้างอยู่ที่ station แรก (s1, STEP_FIELD_CONFIG_ mode 'readonly_register' =
 * ไม่มี control ให้กดเลยไม่ว่า state จะเป็นอะไร) เพราะ fix เดิมทำงานแค่ตอนลงทะเบียนใหม่เท่านั้น ไม่ย้อนแก้งานเก่า
 * ที่ลงทะเบียนไปแล้ว — migration นี้ตามไปแก้ย้อนหลังเฉพาะงานที่ค้างแบบนี้จริงเท่านั้น ใช้ rule เดียวกับ
 * registerNewWork_ (Register.gs) เป๊ะ: auto-fire เฉพาะกรณี "active transition จาก station แรกมีทางเดียวจริง"
 * (เช็คจาก WorkflowTransitions ชีตจริง ไม่เดา/ไม่ fix 's1'/'s2' ตรงๆ) ถ้ามีมากกว่า 1 ทาง (แตกสายจริง) ยกเลิกทันที
 * ไม่แก้อะไรเลย (กันข้าม transition/เดาผล) ปลอดภัยรันซ้ำได้ (idempotent) เพราะรอบที่ 2 จะไม่พบงานค้างเหลือแล้ว
 * รันจาก Editor โดยตรง (ไม่มี _ ต่อท้ายชื่อ — ขึ้น dropdown ได้)
 */
function migrateAutoAdvanceStuckFirstStationWorks() {
  var ss = getSpreadsheet_();
  var station = getFirstActiveStation_(ss);

  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS))
    .filter(function (t) { return t.active && t.from_state === station.station_key; });
  if (transitions.length !== 1) {
    Logger.log('=== ยกเลิก: active transition จาก station แรก (' + station.station_key + ') มี ' + transitions.length +
      ' ทาง ไม่ใช่ 1 ทางพอดี — ไม่ auto-advance ให้ (กันข้ามจุดแตกสายจริงโดยไม่รู้ตัว) ===');
    return;
  }
  var transition = transitions[0];
  var nextStation = getStationsMap_(ss)[transition.to_state];
  if (!nextStation) {
    Logger.log('=== ยกเลิก: ไม่พบ station ปลายทาง "' + transition.to_state + '" ในชีต WorkflowStates ===');
    return;
  }

  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS))
    .filter(function (w) { return w.current_station_key === station.station_key; });
  Logger.log('พบงานค้างอยู่ station แรก (' + station.station_key + ') จำนวน ' + works.length + ' รายการ');
  if (!works.length) { Logger.log('=== ไม่มีงานค้าง — ไม่ต้องทำอะไร ==='); return; }

  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var nowTs = now_();
  works.forEach(function (w) {
    var newOwnerOrg = resolveResponsibleOrg_(nextStation, w);
    updateWorkRow_(ss, w.work_id, {
      current_station_key: nextStation.station_key,
      current_status_public: nextStation.public_status,
      current_owner_org: newOwnerOrg,
      next_step_text: nextStation.public_hint || '',
    });
    appendRowByHeader_(historySheet, SHEET_HEADERS[SHEET.STATUS_HISTORY], {
      history_id: Utilities.getUuid(), work_id: w.work_id, tracking_no: w.tracking_no, action: 'transition',
      from_station: station.station_key, to_station: nextStation.station_key,
      from_org: station.org, to_org: newOwnerOrg,
      action_by: MIGRATION_SYSTEM_MARKER_, action_by_org: '', action_date: nowTs,
      note: transition.button_label + ' (migration แก้งานค้างย้อนหลัง 25/11/2569)',
      revision_reasons: '', revision_due_date: '', attachment_url: '', created_at: nowTs, book_no: '',
    });
    Logger.log('แก้แล้ว: work_id=' + w.work_id + ' tracking_no=' + w.tracking_no + ' ' + station.station_key + ' -> ' + nextStation.station_key);
  });
  Logger.log('=== เสร็จสิ้น: แก้ไปทั้งหมด ' + works.length + ' รายการ ===');
}

/**
 * 2026-11-25 — แก้ BUG-01/BUG-02 (Smoke Test 25/11/2569): Root cause ยืนยันแล้วจาก PART D ของ requirement —
 * ผู้ใช้ต้องการให้ Step 2 (s2 "ตรวจสอบเอกสาร") เป็นจุดตัดสินครบถ้วน/ไม่ครบถ้วนจริงๆ (ไปที่ s3_1 "ครบถ้วน-ส่งเลขา"/
 * s3_2 "ไม่ครบถ้วน-ส่งคืนหน่วยงาน" โดยตรง) ไม่ใช่ผ่าน bare hub s3 แบบที่ migrateAddState3Hub() เคยปรับไว้ก่อนหน้า —
 * เปิด active ของ s2_s3_1/s2_s3_2 กลับมา + ปิด s2_s3 (bare hub) ไม่แตะ station/transition อื่นเลย (s3_s3_1/
 * s3_s3_2 ของเดิมก็ปิด active อยู่แล้ว ไม่ต้องยุ่ง) ผลข้างเคียงที่ตั้งใจ: Step 3 (bare s3) เลิกเป็น decision hub
 * เอง (ไม่มีใครเดินเข้า s3 อีกต่อไป) กลายเป็น single-transition date+book_no ธรรมดา แก้ BUG-02 (two-submit) ไปด้วย
 * โดยไม่ต้อง auto-chain โค้ดเพิ่มเลย เพราะ s3_1/s3_2 คือ main step 3 ของตัวเองอยู่แล้ว (1 แถว 1 submit พอดี)
 */
function migrateRestoreStep2DirectDecision() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  var headers = SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS];
  var idCol = headers.indexOf('transition_id') + 1;
  var activeCol = headers.indexOf('active') + 1;
  var lastRow = sheet.getLastRow();
  var ids = sheet.getRange(2, idCol, lastRow - 1, 1).getValues();

  var targets = { s2_s3: false, s2_s3_1: true, s2_s3_2: true };
  var changed = [];
  for (var i = 0; i < ids.length; i++) {
    var tid = String(ids[i][0]);
    if (!targets.hasOwnProperty(tid)) continue;
    var rowNum = i + 2;
    var oldVal = sheet.getRange(rowNum, activeCol).getValue();
    sheet.getRange(rowNum, activeCol).setValue(targets[tid]);
    changed.push(tid + ': ' + oldVal + ' -> ' + targets[tid]);
  }
  Logger.log('=== เปลี่ยน active ของ transition ===\n' + changed.join('\n'));

  // เช็คงานที่ยังค้างอยู่ bare s3 ตอนนี้ (ถ้ามี) — หลังปิด s2_s3 แล้วจะไม่มีใครเดินเข้า s3 อีก แต่ของเก่าที่ค้างอยู่
  // แล้วจะไม่มี eligible transition เหลือเลย (s3_s3_1/s3_s3_2 ปิดอยู่แล้วก่อนหน้านี้) ไม่กล้าเดาว่าควรไปทาง
  // ครบถ้วน/ไม่ครบถ้วน (ต้องให้คนตัดสิน) แค่รายงานไว้ ไม่แตะข้อมูลงานเหล่านี้เลย
  var stuckAtBareS3 = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS)).filter(function (w) { return w.current_station_key === 's3'; });
  if (stuckAtBareS3.length) {
    Logger.log('=== คำเตือน: พบงาน ' + stuckAtBareS3.length + ' รายการค้างอยู่ station "s3" (bare) อยู่ก่อนรัน migration นี้ — ' +
      'ต้องให้เจ้าหน้าที่ตัดสินครบถ้วน/ไม่ครบถ้วนเองผ่านหน้า Admin (reassign ไป s3_1/s3_2 ตรงๆ) ไม่ได้แก้อัตโนมัติให้ ===');
    stuckAtBareS3.forEach(function (w) { Logger.log('  work_id=' + w.work_id + ' tracking_no=' + w.tracking_no); });
  } else {
    Logger.log('=== ไม่มีงานค้างอยู่ bare s3 — ไม่ต้องทำอะไรเพิ่ม ===');
  }
}

/**
 * 2026-11-26 — requirement "ยกเลิกการตัดสินผ่าน/ไม่ผ่านรอบ 2 ทั้งหมด" (ผู้ใช้ยืนยันชัดเจน): หลังแก้ไขผลงานเสร็จ
 * (เดินครบ s7_2/s7_3 -> s8.x -> s9.x -> s9_4) ให้ถือว่า "ผ่าน" เสมอ ไม่ต้องให้เจ้าหน้าที่เลือกผ่าน/ไม่ผ่านซ้ำอีกรอบ
 * ปิด s9_4_s10_fail ทิ้ง (active=false) เหลือ s9_4_s10_pass ทางเดียว — s9_4 กลายเป็น single-transition ธรรมดา
 * (ไม่มีตัวเลือกให้แสดงอีกต่อไป, renderStaffWorkflowRowsTable_ render เป็นช่องวันที่+เลขหนังสือเฉยๆ ตามกลไกเดิม)
 * ไม่ลบ s9_4_s10_fail ทิ้ง (เก็บไว้เผื่อย้อนนโยบายภายหลัง ตามธรรมเนียมโปรเจกต์ "ไม่ลบทิ้ง") งานเก่าที่เคยบันทึก
 * "ไม่ผ่าน (รอบ 2)" ไปแล้วก่อนหน้านี้ ไม่ถูกแก้ย้อนหลัง (ประวัติ/ผลเดิมยังอยู่ครบ)
 */
function migrateDisableSecondRoundFailOption() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  var headers = SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS];
  var idCol = headers.indexOf('transition_id') + 1;
  var activeCol = headers.indexOf('active') + 1;
  var lastRow = sheet.getLastRow();
  var ids = sheet.getRange(2, idCol, lastRow - 1, 1).getValues();

  var targets = { s9_4_s10_fail: false };
  var changed = [];
  for (var i = 0; i < ids.length; i++) {
    var tid = String(ids[i][0]);
    if (!targets.hasOwnProperty(tid)) continue;
    var rowNum = i + 2;
    var oldVal = sheet.getRange(rowNum, activeCol).getValue();
    sheet.getRange(rowNum, activeCol).setValue(targets[tid]);
    changed.push(tid + ': ' + oldVal + ' -> ' + targets[tid]);
  }
  Logger.log('=== เปลี่ยน active ของ transition ===\n' + changed.join('\n'));

  var stuckAtS94 = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS)).filter(function (w) { return w.current_station_key === 's9_4'; });
  if (stuckAtS94.length) {
    Logger.log('=== มีงาน ' + stuckAtS94.length + ' รายการอยู่ที่ s9_4 พอดีตอนนี้ — ไม่ถูกแตะ ยังกดบันทึกต่อได้ปกติ ' +
      '(ตอนนี้จะเหลือแค่ทางเดียวคือ "ผ่าน" ตามนโยบายใหม่) ===');
    stuckAtS94.forEach(function (w) { Logger.log('  work_id=' + w.work_id + ' tracking_no=' + w.tracking_no); });
  } else {
    Logger.log('=== ไม่มีงานค้างอยู่ s9_4 ตอนนี้ ===');
  }
}

/**
 * 2026-12-08 — requirement "WORKFLOW UPDATE — Preserve First Evaluation & Independent Second Evaluation" ข้อ 4:
 * ผู้ใช้ขอกลับคำตัดสินใจ 2026-11-26 (migrateDisableSecondRoundFailOption() ด้านบน) อย่างชัดเจน — s9_4 ต้องมี 2
 * ตัวเลือกผ่าน/ไม่ผ่านอีกครั้ง เปิด s9_4_s10_fail กลับมา (active=true) ไม่ลบ/ไม่แก้ transition อื่นเลย งานเก่าที่
 * เคยบันทึก "ผ่าน (รอบ 2)" ไปแล้วตอนมีแค่ทางเดียว ไม่ถูกแก้ย้อนหลัง (ประวัติ/ผลเดิมยังอยู่ครบ) ก่อนรันฟังก์ชันนี้ ต้อง
 * รัน migrateAddWorksColumns_() ก่อน 1 ครั้ง (เพิ่มคอลัมน์ evaluation_result_round2 ให้ชีต Works จริง — ดู
 * Constants.gs) ไม่งั้น performStateTransition_ รุ่นใหม่ (Actions.gs) จะเขียนคอลัมน์นี้ไม่ได้
 */
function migrateEnableSecondRoundFailOption() {
  var ss = getSpreadsheet_();
  // 2026-12-15 — หลังรัน migrateSeparateSecondRoundResultStep() แล้ว ห้ามเปิด s9_4_s10_fail กลับมา (จะมีตัวเลือกซ้ำ
  // และข้ามขั้นตอนที่ 8 อีก)
  var separated = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS))
    .some(function (t) { return t.transition_id === 's9_4_s9_4_2'; });
  if (separated) {
    Logger.log('ข้าม — ใช้เส้นทางใหม่ s9_4 -> s9_4_1/s9_4_2 -> s10 แล้ว ไม่ต้องรันฟังก์ชันนี้อีก');
    return;
  }
  var sheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  var headers = SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS];
  var idCol = headers.indexOf('transition_id') + 1;
  var activeCol = headers.indexOf('active') + 1;
  var lastRow = sheet.getLastRow();
  var ids = sheet.getRange(2, idCol, lastRow - 1, 1).getValues();

  var targets = { s9_4_s10_fail: true };
  var changed = [];
  for (var i = 0; i < ids.length; i++) {
    var tid = String(ids[i][0]);
    if (!targets.hasOwnProperty(tid)) continue;
    var rowNum = i + 2;
    var oldVal = sheet.getRange(rowNum, activeCol).getValue();
    sheet.getRange(rowNum, activeCol).setValue(targets[tid]);
    changed.push(tid + ': ' + oldVal + ' -> ' + targets[tid]);
  }
  Logger.log('=== เปลี่ยน active ของ transition ===\n' + changed.join('\n'));
  Logger.log('=== s9_4 กลับมามี 2 ตัวเลือก (ผ่าน/ไม่ผ่าน) แล้ว — ต้องรัน migrateAddWorksColumns_() มาก่อนหน้านี้แล้ว ===');
}

/**
 * 2026-12-08 — requirement "WORKFLOW UPDATE — Preserve First Evaluation & Independent Second Evaluation" ข้อ 13:
 * ตรวจสอบย้อนหลังว่ามีงานจริงกี่รายการที่ evaluation_result (ผลรอบแรก) ถูกผลรอบ 2 เขียนทับไปแล้วจริง (ก่อนแก้
 * performStateTransition_ ให้แยกคอลัมน์ — ดู Actions.gs) READ-ONLY ล้วนๆ (Logger.log อย่างเดียว ไม่มี setValue ที่
 * ไหนเลย) หางานที่เข้าเงื่อนไขทั้งหมดต่อไปนี้จริง:
 *   1) StatusHistory มีแถว transition from_station='s7' ไป to_station='s7_2'/'s7_3' (เคยมีผลรอบแรกเป็น "ต้องแก้ไข"
 *      จริง — ไม่ใช่ "ผ่าน"/"ไม่ผ่าน" ตรงตัวจาก s7_1/s7_4 ซึ่งไม่เข้า loop รอบ 2 เลย ไม่เสี่ยงชนกัน)
 *   2) StatusHistory มีแถว transition from_station='s9_4' จริง (ผ่านรอบ 2 มาแล้วจริง)
 *   3) work.evaluation_result ปัจจุบัน (คอลัมน์เดิม) เป็น "ผ่าน"/"ไม่ผ่าน" ตรงตัว (ยืนยันว่าถูกรอบ 2 เขียนทับไปแล้ว
 *      จริง ไม่ใช่ "แก้ไข 2/6 เดือน" ของรอบแรกที่ควรจะเป็น)
 * แสดงค่าที่ "ควรจะเป็น" ของผลรอบแรกจากแถว StatusHistory ข้อ 1 (to_station) ให้ดูเทียบด้วย เผื่อต้องตัดสินใจ
 * backfill ภายหลัง (ฟังก์ชันนี้ไม่ backfill เอง ตามที่ระบุ "ห้ามแก้ไขข้อมูล Production ย้อนหลังโดยไม่ได้รับอนุมัติ")
 */
function diagnoseEvaluationResultRound2Overwrite() {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var history = readSheetAsObjects_(ss.getSheetByName(SHEET.STATUS_HISTORY));

  var affected = [];
  works.forEach(function (w) {
    var round1Revision = history.filter(function (h) {
      return h.action === 'transition' && h.from_station === 's7' && (h.to_station === 's7_2' || h.to_station === 's7_3') &&
        h.work_id === w.work_id;
    }).sort(function (a, b) { return new Date(b.created_at).getTime() - new Date(a.created_at).getTime(); })[0];
    if (!round1Revision) return;

    var round2 = history.filter(function (h) {
      return h.action === 'transition' && h.from_station === 's9_4' && h.work_id === w.work_id;
    }).sort(function (a, b) { return new Date(b.created_at).getTime() - new Date(a.created_at).getTime(); })[0];
    if (!round2) return;

    if (w.evaluation_result !== 'ผ่าน' && w.evaluation_result !== 'ไม่ผ่าน') return;

    affected.push({
      work_id: w.work_id, tracking_no: w.tracking_no,
      evaluation_result_now: w.evaluation_result, round1_to_station: round1Revision.to_station,
      round1_book_no: round1Revision.book_no, round1_action_date: round1Revision.action_date,
      round2_action_date: round2.action_date,
    });
  });

  Logger.log('ตรวจทั้งหมด ' + works.length + ' งาน — พบ evaluation_result ถูกผลรอบ 2 เขียนทับผลรอบแรกจริง ' + affected.length + ' รายการ');
  affected.forEach(function (a) {
    Logger.log('work_id=' + a.work_id + ' | tracking_no=' + a.tracking_no +
      ' | evaluation_result ปัจจุบัน (ถูกทับแล้ว)="' + a.evaluation_result_now + '"' +
      ' | ผลรอบแรกที่ควรจะเป็นจริง (จาก StatusHistory)="' + a.round1_to_station + '"' +
      ' | เลขหนังสือรอบแรก="' + a.round1_book_no + '" | วันที่รอบแรก=' + a.round1_action_date +
      ' | วันที่รอบ 2=' + a.round2_action_date);
  });
  Logger.log('=== จบรายการ (' + affected.length + ' รายการ) — ไม่มีการแก้ไขข้อมูลใดๆ จากฟังก์ชันนี้ ===');
}

/**
 * 2026-12-09 — ผู้ใช้รัน diagnoseEvaluationResultRound2Overwrite() แล้วยืนยัน 2 รายการที่ได้รับผลกระทบจริง
 * (302 งาน) และอนุมัติให้ "เขียน evaluation_result กลับเป็นผลรอบแรกจริง + ย้ายค่าที่ถูกทับไปเก็บที่
 * evaluation_result_round2 แทน" (ไม่เสียข้อมูล แค่ย้ายที่เก็บให้ถูกคอลัมน์ — เหมือน repairPositionNoCorruption()
 * รอบก่อน) เขียน work_id/ค่าตายตัวทั้ง 2 รายการจาก Log รอบนั้นตรงๆ (ไม่ re-scan ด้วย
 * diagnoseEvaluationResultRound2Overwrite() ซ้ำ กันพลาดถ้ามีงานใหม่เข้าเงื่อนไขเดียวกันโดยไม่ตั้งใจหลัง Log ถูก
 * บันทึกไว้) ทั้งสองรายการรอบแรกจริงคือ s7_2 (ตาม Log) จึงคืนค่าเป็น "แก้ไข 2 เดือน" ตรงกับ
 * WORKFLOW_TRANSITIONS_SEED.s7_s7_2.result_value (Constants.gs) เขียน AuditLog 2 รายการต่องาน (1 รายการต่อ
 * field ที่เปลี่ยน) เก็บค่าเดิม (ที่ผิด) ไว้เป็นหลักฐาน ไม่ลบ/แก้ field อื่นใดเลย (current_station_key/
 * current_status_public ไม่ถูกแตะ — งานเดินมาถึง s10 จริงแล้วตาม StatusHistory ไม่เปลี่ยน) รันจาก Editor ครั้งเดียว
 * แล้วดู Log ยืนยันผล
 */
function repairEvaluationResultRound2Overwrite() {
  var ss = getSpreadsheet_();
  var fixes = [
    { work_id: '54e53db0-fbc6-4131-b40d-de5bc7634112', tracking_no: '69-289', round1Result: 'แก้ไข 2 เดือน', round2Result: 'ผ่าน' },
    { work_id: '9753214b-7e06-4819-80a0-4f876c851102', tracking_no: '69-290', round1Result: 'แก้ไข 2 เดือน', round2Result: 'ผ่าน' },
  ];

  var fixedCount = 0;
  fixes.forEach(function (fx) {
    var work = findWorkById_(ss, fx.work_id);
    if (!work) { Logger.log('ข้าม — ไม่พบ work_id=' + fx.work_id); return; }
    var oldValue = work.evaluation_result;

    updateWorkRow_(ss, fx.work_id, {
      evaluation_result: fx.round1Result,
      evaluation_result_round2: fx.round2Result,
    });

    appendRowByHeader_(ss.getSheetByName(SHEET.AUDIT_LOG), SHEET_HEADERS[SHEET.AUDIT_LOG], {
      audit_id: Utilities.getUuid(), timestamp: now_(), user_email: 'system',
      action: 'fix_evaluation_result_round2_overwrite', work_id: fx.work_id,
      field_changed: 'evaluation_result', old_value: oldValue, new_value: fx.round1Result,
    });
    appendRowByHeader_(ss.getSheetByName(SHEET.AUDIT_LOG), SHEET_HEADERS[SHEET.AUDIT_LOG], {
      audit_id: Utilities.getUuid(), timestamp: now_(), user_email: 'system',
      action: 'fix_evaluation_result_round2_overwrite', work_id: fx.work_id,
      field_changed: 'evaluation_result_round2', old_value: '', new_value: fx.round2Result,
    });

    fixedCount++;
    Logger.log('แก้แล้ว: work_id=' + fx.work_id + ' tracking_no=' + fx.tracking_no +
      ' | evaluation_result: "' + oldValue + '" -> "' + fx.round1Result + '"' +
      ' | evaluation_result_round2: "" -> "' + fx.round2Result + '"');
  });

  Logger.log('=== แก้ evaluation_result/evaluation_result_round2 สำเร็จ ' + fixedCount + ' / ' + fixes.length + ' รายการ ===');
}

/** สร้าง+seed ชีต Master Data ใหม่ — ข้ามการ seed ถ้าชีตมีข้อมูลอยู่แล้ว (MasterMedicalDomains/Specialties
 *  เก็บไว้เป็นหลักฐานเดิม ไม่ลบ แต่เลิก seed/อ้างอิงต่อแล้ว 2026-09-15 รอบ 3 — ดูเหตุผลที่ Constants.gs) */
function migrateAddMasterDataSheets_() {
  var ss = getSpreadsheet_();

  var posSheet = ensureSheet_(ss, SHEET.MASTER_POSITIONS, SHEET_HEADERS[SHEET.MASTER_POSITIONS]);
  if (posSheet.getLastRow() <= 1) {
    getMasterPositionsSeed_().forEach(function (row) { appendRowByHeader_(posSheet, SHEET_HEADERS[SHEET.MASTER_POSITIONS], row); });
    Logger.log('seed MasterPositions แล้ว (' + getMasterPositionsSeed_().length + ' แถว)');
  } else {
    Logger.log('ชีต MasterPositions มีข้อมูลอยู่แล้ว — ข้าม');
  }

  var specialtySheet = ensureSheet_(ss, SHEET.MASTER_SPECIALTIES, SHEET_HEADERS[SHEET.MASTER_SPECIALTIES]);
  if (specialtySheet.getLastRow() <= 1) {
    getMasterSpecialtiesSeed_().forEach(function (row) { appendRowByHeader_(specialtySheet, SHEET_HEADERS[SHEET.MASTER_SPECIALTIES], row); });
    Logger.log('seed MasterSpecialties แล้ว (' + getMasterSpecialtiesSeed_().length + ' แถว จากข้อมูลจริง 244 รายใน Excel เดิม)');
  } else {
    Logger.log('ชีต MasterSpecialties มีข้อมูลอยู่แล้ว — ข้าม');
  }
}

/**
 * Sync MasterPositions ให้มีตำแหน่งหลัก 10 รายการตามที่ผู้ใช้กำหนด 2026-09-15 (รอบ 3) — อ้างอิงชื่อ
 * (position_name) เป็น key จับคู่ (ไม่ใช่ code เพราะตอน seed ครั้งแรกมีแค่ "นายแพทย์" code เดิมคือ "md"
 * ไม่ตรงกับ "DOCTOR" ที่ผู้ใช้ระบุรอบนี้) เจอชื่อเดิมอยู่แล้ว = อัปเดต code/สายงาน/ลำดับ/active ให้ตรง seed
 * ใหม่ทั้งหมด (รวม code เปลี่ยนได้ปลอดภัย เพราะ Works เก็บ position เป็นชื่อข้อความ ไม่ได้อ้างอิง code)
 * ไม่เจอ = เพิ่มแถวใหม่ — ตำแหน่งอื่นที่ Admin เพิ่มเองนอกเหนือ 10 รายการนี้ไม่ถูกแตะต้อง
 * รันด้วยตนเองจาก Apps Script Editor ครั้งเดียว ปลอดภัยรันซ้ำได้
 */
function migrateSyncCorePositions() {
  var ss = getSpreadsheet_();
  var sheet = ensureSheet_(ss, SHEET.MASTER_POSITIONS, SHEET_HEADERS[SHEET.MASTER_POSITIONS]);
  var existingByName = {};
  readSheetAsObjects_(sheet).forEach(function (row) { existingByName[row.position_name] = row; });

  var added = 0, updated = 0;
  getMasterPositionsSeed_().forEach(function (seedRow) {
    if (existingByName[seedRow.position_name]) {
      updateSheetRowByKey_(sheet, 'position_name', seedRow.position_name, seedRow);
      updated++;
    } else {
      appendRowByHeader_(sheet, SHEET_HEADERS[SHEET.MASTER_POSITIONS], seedRow);
      added++;
    }
  });
  Logger.log('sync ตำแหน่งหลัก 10 รายการเรียบร้อย (เพิ่มใหม่ ' + added + ', อัปเดต ' + updated + ') — ' +
    'ตำแหน่งอื่นที่ Admin เพิ่มเองนอกเหนือ 10 รายการนี้ไม่ถูกแตะต้อง ตรวจสอบผลที่ Admin > ข้อมูลหลัก');
}

/** อ่านค่า Settings ตัวเดียวแบบสะดวก (ใช้ตอน install เท่านั้น — ส่วนอื่นควรใช้ getSetting() ใน Settings.gs ที่จะเพิ่มใน Part ถัดไป) */
function getSettingValue_(ss, key) {
  var sheet = ss.getSheetByName(SHEET.SETTINGS);
  var rows = readSheetAsObjects_(sheet);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].setting_key === key) return rows[i].setting_value;
  }
  return null;
}

/**
 * ลบข้อมูลทดสอบค้าง 3 รายการ (2026-09-24 ผู้ใช้ระบุจากหน้าทะเบียนจริง) — เลขทะเบียนรูปแบบเก่า
 * "อวช11-2569-000XX" (ก่อนเปลี่ยนรูปแบบเป็น "69-XXX" ที่ตกลงกันไปก่อนหน้านี้ในโปรเจกต์) ชื่อผลงาน/หน่วยงาน
 * เป็นข้อมูลทดสอบชัดเจน ("ทดสอบ"/"โรงพยาบาลทดสอบ") ไม่ใช่ของจริง — ลบตาม tracking_no ตรงเป๊ะเท่านั้น
 * (Works + StatusHistory ที่ match work_id) รันเองจาก Editor เท่านั้น: รัน auditTestRecordsBeforeDelete()
 * ดู Log ยืนยันก่อนเสมอ แล้วค่อยรัน deleteTestRecords() ปลอดภัยรันซ้ำได้ (ไม่พบแล้วก็แค่ไม่ลบอะไร)
 */
var TEST_RECORDS_TO_DELETE_ = ['อวช11-2569-00012', 'อวช11-2569-00013', 'อวช11-2569-00014'];

function auditTestRecordsBeforeDelete() {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var matched = works.filter(function (w) { return TEST_RECORDS_TO_DELETE_.indexOf(w.tracking_no) !== -1; });
  if (!matched.length) {
    Logger.log('ไม่พบรายการที่ตรงกับ tracking_no ที่ระบุเลย (' + TEST_RECORDS_TO_DELETE_.join(', ') + ') — อาจถูกลบไปแล้ว');
    return;
  }
  matched.forEach(function (w) {
    var hist = getHistoryForWork_(ss, w.work_id);
    Logger.log('tracking_no=' + w.tracking_no + ' | work_id=' + w.work_id +
      ' | ชื่อผลงาน="' + w.work_title + '" | หน่วยงาน="' + w.org_from + '"' +
      ' | เจ้าของ="' + (w.title_name || '') + (w.first_name || '') + ' ' + (w.last_name || '') + '"' +
      ' | created_by=' + w.created_by + ' | ประวัติ ' + hist.length + ' แถว (action: ' + hist.map(function (h) { return h.action; }).join(', ') + ')');
  });
  Logger.log('=== พบ ' + matched.length + '/' + TEST_RECORDS_TO_DELETE_.length + ' รายการตรงกับที่จะลบ — ' +
    'ตรวจสอบให้ครบก่อนรัน deleteTestRecords() ===');
}

function deleteTestRecords() {
  var ss = getSpreadsheet_();
  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);

  var works = readSheetAsObjects_(worksSheet);
  var toDelete = {};
  works.forEach(function (w) {
    if (TEST_RECORDS_TO_DELETE_.indexOf(w.tracking_no) !== -1) toDelete[w.work_id] = w.tracking_no;
  });
  if (!Object.keys(toDelete).length) {
    Logger.log('ไม่พบรายการที่ตรงกับ tracking_no ที่ระบุเลย (' + TEST_RECORDS_TO_DELETE_.join(', ') + ') — อาจถูกลบไปแล้ว');
    return;
  }

  var worksHeaders = worksSheet.getRange(1, 1, 1, worksSheet.getLastColumn()).getValues()[0];
  var workIdColW = worksHeaders.indexOf('work_id') + 1;
  var deletedWorks = 0;
  for (var r = worksSheet.getLastRow(); r >= 2; r--) {
    var wid = worksSheet.getRange(r, workIdColW).getValue();
    if (toDelete[wid]) { Logger.log('ลบ Works แถว ' + r + ' (tracking_no=' + toDelete[wid] + ')'); worksSheet.deleteRow(r); deletedWorks++; }
  }

  var historyHeaders = historySheet.getRange(1, 1, 1, historySheet.getLastColumn()).getValues()[0];
  var workIdColH = historyHeaders.indexOf('work_id') + 1;
  var deletedHistory = 0;
  for (var r2 = historySheet.getLastRow(); r2 >= 2; r2--) {
    if (toDelete[historySheet.getRange(r2, workIdColH).getValue()]) { historySheet.deleteRow(r2); deletedHistory++; }
  }

  Logger.log('=== deleteTestRecords เสร็จ — ลบ Works ' + deletedWorks + ' แถว, StatusHistory ' + deletedHistory + ' แถว ===');
}

/**
 * รายชื่อ tracking_no + qr_token ตัวอย่างจากชีตจริง (2026-09-25, ผู้ใช้ขอ — ไว้หา token มาทดสอบหน้าสแกน QR
 * เองโดยไม่ต้องสแกนจริง) log เฉพาะ 10 รายการล่าสุดที่ยังไม่จบกระบวนการ (ไม่ done/terminated) ก่อน — เอา token
 * ไปแปะต่อท้าย URL แบบ ...?page=scan&t=<token> เปิดดูหน้าสแกนได้เลย อ่านอย่างเดียว ไม่แก้ข้อมูลใดๆ
 */
function logSampleQrTokens() {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS))
    .filter(function (w) { return TERMINAL_STATUSES_.indexOf(w.current_status_public) === -1; })
    .sort(byUpdatedAtDesc_)
    .slice(0, 10);
  if (!works.length) {
    Logger.log('ไม่พบงานที่ยังไม่จบกระบวนการเลย — ลองดูทุกงานแทนที่ Works sheet โดยตรง');
    return;
  }
  works.forEach(function (w) {
    Logger.log('tracking_no=' + w.tracking_no + ' | qr_token=' + w.qr_token + ' | สถานะ=' + w.current_station_key);
  });
  Logger.log('=== เอา qr_token ตัวไหนก็ได้ข้างบน ไปต่อท้าย URL: ' + getWebAppUrl_() + '?page=scan&t=<qr_token> ===');
}

/**
 * เพิ่มขั้นตอนย่อยใหม่ 3.3 "ไม่ครบถ้วน-รอเจ้าของผลงานแก้ไข" (2026-09-25 ผู้ใช้ขอ — ยืนยันตำแหน่งแล้ว: แทรกหลัง
 * 3.2 เดิม) เดิม 3.2 "ไม่ครบถ้วน-ส่งคืนหน่วยงาน" กด "ส่งเอกสารกลับมาแล้ว (ตรวจสอบใหม่)" ครั้งเดียวกลับเข้า 2
 * ตรงๆ ตอนนี้แยกเป็น 2 ขั้น (pattern เดียวกับ 8.2->8.3->8.4 ที่มีอยู่แล้วในระบบ):
 *   3.2 (ส่งคืนหน่วยงาน, org=ORG_FROM เดิม ไม่แตะ)
 *   -> ปุ่มใหม่ "แจ้งเจ้าของผลงานแล้ว"
 *   -> 3.3 (รอเจ้าของผลงานแก้ไข, org=ORG_FROM ใหม่, standard_days=7 เท่า 3.2 เดิม — ยังไม่มีข้อมูลจริงมากำหนด
 *      เป็นอย่างอื่น ปรับได้ทีหลังผ่านหน้า Admin > จัดการ Workflow)
 *   -> ปุ่ม "ส่งเอกสารกลับมาแล้ว (ตรวจสอบใหม่)" (label เดิมทุกตัวอักษร ย้ายจุดเริ่มมาเป็น 3.3 แทน)
 *   -> กลับเข้า 2 เหมือนเดิม
 *
 * ไม่ลบ transition เดิม (s3_2_s2) ทิ้ง แค่ตั้ง active=false (ประวัติเก่าใน StatusHistory ที่เคยใช้เส้นทางนี้
 * เป็น append-only อยู่แล้ว ไม่กระทบ) ปลอดภัยรันซ้ำได้ (idempotent — เช็คมี 's3_3'/transition ใหม่แล้วข้าม)
 * รันเองจาก Apps Script Editor เท่านั้น หลังรันแล้วตรวจสอบผลที่หน้า Admin > จัดการ Workflow
 */
function migrateAddState33() {
  var ss = getSpreadsheet_();
  var statesSheet = ss.getSheetByName(SHEET.WORKFLOW_STATES);
  var transSheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  if (!statesSheet || !transSheet) {
    Logger.log('ไม่พบชีต WorkflowStates/WorkflowTransitions — ยังไม่เคยรัน migrateToWorkflowStates() มาก่อน ต้องรันนั้นก่อน');
    return;
  }

  var states = readSheetAsObjects_(statesSheet);
  if (states.some(function (s) { return s.station_key === 's3_3'; })) {
    Logger.log('มีขั้นตอน 3.3 อยู่แล้ว — ข้าม (idempotent)');
  } else {
    var stateHeaders = SHEET_HEADERS[SHEET.WORKFLOW_STATES];
    appendRowByHeader_(statesSheet, stateHeaders, {
      station_key: 's3_3', station_order: '3.3', station_name: 'ไม่ครบถ้วน-รอเจ้าของผลงานแก้ไข',
      org: 'ORG_FROM', standard_days: 7, public_status: 'need_revision', receive_role: '', approve_role: '',
      notify_method: '', active: true,
      public_hint: 'เอกสารไม่ครบถ้วน อยู่ระหว่างรอเจ้าของผลงานจัดเตรียมเอกสารเพิ่มเติมให้ครบถ้วน กรุณาส่งเอกสารที่จัดเตรียมเสร็จแล้วกลับผ่านหน่วยงานต้นสังกัดโดยเร็ว',
    });
    // station_order เป็นสตริงตัวเลขล้วน ("3.3") — บังคับ setNumberFormat('@') กันถูก Sheets auto-detect เป็น
    // Number ตอน appendRow (บั๊กคลาสเดียวกับ team_no/tracking_no/station_order ที่เจอมาแล้วหลายรอบในโปรเจกต์นี้)
    var orderCol = stateHeaders.indexOf('station_order') + 1;
    statesSheet.getRange(statesSheet.getLastRow(), orderCol).setNumberFormat('@').setValue('3.3');
    Logger.log('เพิ่มขั้นตอน 3.3 "ไม่ครบถ้วน-รอเจ้าของผลงานแก้ไข" (org=ORG_FROM, standard_days=7) เรียบร้อย');
  }

  var transitions = readSheetAsObjects_(transSheet);
  var transHeaders = SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS];
  var byId = {};
  transitions.forEach(function (t) { byId[t.transition_id] = t; });

  if (byId['s3_2_s2'] && byId['s3_2_s2'].active !== false && String(byId['s3_2_s2'].active) !== 'false') {
    updateSheetRowByKey_(transSheet, 'transition_id', 's3_2_s2', { active: false });
    Logger.log('ปิดเส้นทางเดิม s3_2_s2 (active=false, ไม่ลบทิ้ง) — แทนที่ด้วย s3_2 -> s3_3 -> s2 ใหม่');
  } else if (!byId['s3_2_s2']) {
    Logger.log('ไม่พบ transition s3_2_s2 เดิม (อาจเคยปิดไปแล้ว) — ข้าม');
  }

  if (!byId['s3_2_s3_3']) {
    appendRowByHeader_(transSheet, transHeaders, {
      transition_id: 's3_2_s3_3', from_state: 's3_2', to_state: 's3_3',
      button_label: 'แจ้งเจ้าของผลงานแล้ว', requires_note: false, result_value: '', active: true,
    });
    Logger.log('เพิ่มเส้นทาง s3_2 -> s3_3 ("แจ้งเจ้าของผลงานแล้ว") เรียบร้อย');
  }

  if (!byId['s3_3_s2']) {
    appendRowByHeader_(transSheet, transHeaders, {
      transition_id: 's3_3_s2', from_state: 's3_3', to_state: 's2',
      button_label: 'ส่งเอกสารกลับมาแล้ว (ตรวจสอบใหม่)', requires_note: false, result_value: '', active: true,
    });
    Logger.log('เพิ่มเส้นทาง s3_3 -> s2 ("ส่งเอกสารกลับมาแล้ว (ตรวจสอบใหม่)") เรียบร้อย');
  }

  Logger.log('=== migrateAddState33 เสร็จ — ตรวจสอบผลที่หน้า Admin > จัดการ Workflow ===');
}

/**
 * ตรวจสอบว่า state 3.3 ถูกใช้งานจริงบนชีตจริงหรือไม่ (2026-10-07 ก่อนปิด/ลบ 3.3 ตามที่ผู้ใช้ขอ) — เช็คครบ 4 จุด:
 * Works.current_station_key, StatusHistory.from_station/to_station, WorkflowTransitions ที่ชี้ไป/จาก 3.3
 * รันจาก Editor ก่อนเสมอ แล้วดู Log — ไม่ว่าผลจะเจอหรือไม่เจอ migrateAddState3Hub() จะ "ปิด active" เท่านั้น
 * ไม่ลบแถวทิ้งอยู่ดี (ปลอดภัยกว่า ไม่เสี่ยง Timeline/ประวัติเก่าพังแม้ปัจจุบันจะยังไม่มีงานใดอ้างอิงก็ตาม)
 */
function auditState33Usage() {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var worksOn33 = works.filter(function (w) { return w.current_station_key === 's3_3'; });
  Logger.log('1) Works ที่ current_station_key = s3_3 อยู่ตอนนี้: ' + worksOn33.length + ' รายการ' +
    (worksOn33.length ? ' (tracking_no: ' + worksOn33.map(function (w) { return w.tracking_no; }).join(', ') + ')' : ''));

  var history = readSheetAsObjects_(ss.getSheetByName(SHEET.STATUS_HISTORY));
  var historyOn33 = history.filter(function (h) { return h.from_station === 's3_3' || h.to_station === 's3_3'; });
  Logger.log('2) StatusHistory ที่อ้างอิง s3_3 (from หรือ to): ' + historyOn33.length + ' แถว');

  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS));
  var transOn33 = transitions.filter(function (t) { return t.from_state === 's3_3' || t.to_state === 's3_3'; });
  Logger.log('3) WorkflowTransitions ที่ชี้ไป/จาก s3_3: ' + transOn33.map(function (t) { return t.transition_id + '(active=' + t.active + ')'; }).join(', '));

  Logger.log('=== สรุป: ' + (worksOn33.length || historyOn33.length
    ? 'มีข้อมูลจริงอ้างอิง s3_3 อยู่ — ห้ามลบแถว state ทิ้ง ต้องปิด active เท่านั้น (migrateAddState3Hub() ทำแบบนี้อยู่แล้ว)'
    : 'ไม่พบข้อมูลจริงอ้างอิง s3_3 เลยตอนนี้ — แต่ migrateAddState3Hub() ยังเลือกปิด active แทนการลบอยู่ดี เพื่อความปลอดภัยสูงสุด (กันกรณี StatusHistory เก่าที่อาจตกหล่นจากการตรวจ หรือมีงานในอนาคตที่อ้างอิงย้อนหลัง)') + ' ===');
}

/**
 * เพิ่ม state "3" เป็นขั้นตอนจริงคั่นกลางระหว่าง 2 กับ 3.1/3.2 (2026-10-07 ตามที่ผู้ใช้ขอ) — เดิม 2 แตกสายตรงไป
 * 3.1/3.2 เลย (ยืนยันกับผู้ใช้แล้วว่าต้องการให้เป็นขั้นตอนจริงที่เจ้าหน้าที่กดส่งเอกสารเข้า 3 ก่อน แยกเป็นคนละ
 * action กับการตัดสินครบถ้วน/ไม่ครบถ้วน เหมือน pattern ของ state 7 ที่มีอยู่แล้ว: 6->7(bare)->แตกสาย 7.1-7.4)
 *
 * ทำ 3 อย่าง (idempotent รันซ้ำได้ปลอดภัย):
 *  1. เพิ่ม state "3" (ถ้ายังไม่มี)
 *  2. ปิด active ของ s2_s3_1/s2_s3_2 เดิม (ไม่ลบ) + เพิ่ม s2_s3, s3_s3_1, s3_s3_2 ใหม่
 *  3. ปิด active ของ s3_3 + s3_2_s3_3/s3_3_s2 (เลิกใช้) + เปิด active ของ s3_2_s2 เดิมกลับมา (เส้นทางที่มีอยู่
 *     แล้วก่อนเพิ่ม 3.3 ครั้งก่อน — reuse ของเดิม ไม่ใช่เส้นทางใหม่ที่เดาขึ้นเอง ตามที่ผู้ใช้กำชับ)
 *
 * ห้าม renumber state 4 เป็นต้นไป (ไม่แตะเลย) ห้ามเปลี่ยน code 3.1/3.2 (คงเดิมทุกตัวอักษร) ไม่ลบประวัติย้อนหลัง
 * (ปิด active เท่านั้นทุกจุด) รันเองจาก Apps Script Editor แนะนำให้รัน auditState33Usage() ดูก่อนเสมอ
 */
function migrateAddState3Hub() {
  var ss = getSpreadsheet_();
  var statesSheet = ss.getSheetByName(SHEET.WORKFLOW_STATES);
  var transSheet = ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS);
  if (!statesSheet || !transSheet) {
    Logger.log('ไม่พบชีต WorkflowStates/WorkflowTransitions — ต้องรัน migrateToWorkflowStates() ก่อน');
    return;
  }

  // 1) เพิ่ม state "3"
  var states = readSheetAsObjects_(statesSheet);
  if (states.some(function (s) { return s.station_key === 's3'; })) {
    Logger.log('มีขั้นตอน "3" อยู่แล้ว — ข้าม (idempotent)');
  } else {
    var stateHeaders = SHEET_HEADERS[SHEET.WORKFLOW_STATES];
    appendRowByHeader_(statesSheet, stateHeaders, {
      station_key: 's3', station_order: '3', station_name: 'ส่งเอกสารให้เลขาคณะกรรมการฯ',
      org: 'สนง เขต', standard_days: 1, public_status: 'checking', receive_role: '', approve_role: '',
      notify_method: '', active: true, public_hint: '',
    });
    // station_order เป็นสตริงตัวเลขล้วน ("3") — บังคับ setNumberFormat('@') กัน Sheets auto-detect เป็น Number
    // ตอน appendRow (บั๊กคลาสเดียวกับที่เจอมาแล้วหลายรอบในโปรเจกต์นี้ — station_order/tracking_no/team_no)
    var orderCol = stateHeaders.indexOf('station_order') + 1;
    statesSheet.getRange(statesSheet.getLastRow(), orderCol).setNumberFormat('@').setValue('3');
    Logger.log('เพิ่มขั้นตอน "3" "ส่งเอกสารให้เลขาคณะกรรมการฯ" (org=สนง เขต, standard_days=1) เรียบร้อย');
  }

  var transitions = readSheetAsObjects_(transSheet);
  var transHeaders = SHEET_HEADERS[SHEET.WORKFLOW_TRANSITIONS];
  var byId = {};
  transitions.forEach(function (t) { byId[t.transition_id] = t; });

  function isActive(t) { return !!t && t.active !== false && String(t.active) !== 'false'; }

  // 2) ปิดเส้นทางเดิม 2->3.1/3.2 ตรงๆ (ไม่ลบ) + เพิ่มเส้นทางใหม่ผ่าน "3"
  ['s2_s3_1', 's2_s3_2'].forEach(function (id) {
    if (isActive(byId[id])) {
      updateSheetRowByKey_(transSheet, 'transition_id', id, { active: false });
      Logger.log('ปิดเส้นทางเดิม ' + id + ' (active=false, ไม่ลบทิ้ง) — แทนที่ด้วยเส้นทางผ่าน state "3" ใหม่');
    }
  });
  if (!byId['s2_s3']) {
    appendRowByHeader_(transSheet, transHeaders, {
      transition_id: 's2_s3', from_state: 's2', to_state: 's3',
      button_label: 'ส่งเอกสารให้เลขาคณะกรรมการฯ', requires_note: false, result_value: '', active: true,
    });
    Logger.log('เพิ่มเส้นทาง s2 -> s3 ("ส่งเอกสารให้เลขาคณะกรรมการฯ") เรียบร้อย');
  }
  if (!byId['s3_s3_1']) {
    appendRowByHeader_(transSheet, transHeaders, {
      transition_id: 's3_s3_1', from_state: 's3', to_state: 's3_1',
      button_label: 'ครบถ้วน → ส่งเลขา', requires_note: false, result_value: '', active: true,
    });
    Logger.log('เพิ่มเส้นทาง s3 -> s3_1 ("ครบถ้วน → ส่งเลขา") เรียบร้อย');
  }
  if (!byId['s3_s3_2']) {
    appendRowByHeader_(transSheet, transHeaders, {
      transition_id: 's3_s3_2', from_state: 's3', to_state: 's3_2',
      button_label: 'ไม่ครบถ้วน → ส่งคืนหน่วยงาน', requires_note: true, result_value: '', active: true,
    });
    Logger.log('เพิ่มเส้นทาง s3 -> s3_2 ("ไม่ครบถ้วน → ส่งคืนหน่วยงาน") เรียบร้อย');
  }

  // 3) เลิกใช้ 3.3 — ปิด active ของ state 3.3 เอง + transition เข้า/ออก 3.3 + คืนเส้นทางเดิม 3.2->2 ตรงๆ กลับมา
  var state33 = states.filter(function (s) { return s.station_key === 's3_3'; })[0];
  if (state33 && state33.active !== false && String(state33.active) !== 'false') {
    updateSheetRowByKey_(statesSheet, 'station_key', 's3_3', { active: false });
    Logger.log('ปิด active ของ state 3.3 "ไม่ครบถ้วน-รอเจ้าของผลงานแก้ไข" (ไม่ลบแถวทิ้ง — เก็บไว้เพื่อ Audit/History)');
  } else if (!state33) {
    Logger.log('ไม่พบ state s3_3 ในชีต — ข้าม (อาจยังไม่เคยรัน migrateAddState33() มาก่อน)');
  }
  ['s3_2_s3_3', 's3_3_s2'].forEach(function (id) {
    if (isActive(byId[id])) {
      updateSheetRowByKey_(transSheet, 'transition_id', id, { active: false });
      Logger.log('ปิดเส้นทาง ' + id + ' (เลิกใช้ 3.3 แล้ว, ไม่ลบทิ้ง)');
    }
  });
  if (byId['s3_2_s2'] && !isActive(byId['s3_2_s2'])) {
    updateSheetRowByKey_(transSheet, 'transition_id', 's3_2_s2', { active: true });
    Logger.log('เปิดเส้นทางเดิม s3_2_s2 (3.2 -> 2 ตรงๆ) กลับมาใช้งาน — คืนสภาพก่อนเพิ่ม 3.3 ตามที่ผู้ใช้ขอ (reuse เส้นทางเดิม ไม่สร้างใหม่)');
  } else if (!byId['s3_2_s2']) {
    Logger.log('=== คำเตือน: ไม่พบ transition s3_2_s2 เดิมในชีตเลย (อาจไม่เคยมี/ถูกลบไปจริงๆ) ต้องสร้างเส้นทาง 3.2->2 เองด้วยมือผ่านหน้า Admin > จัดการ Workflow ===');
  }

  Logger.log('=== migrateAddState3Hub เสร็จ — ตรวจสอบผลที่หน้า Admin > จัดการ Workflow (2 ควรเห็นปุ่มเดียว "ส่งเอกสารให้เลขาคณะกรรมการฯ" ไปที่ 3, แล้ว 3 ควรเห็น 2 ปุ่มแตกสายไป 3.1/3.2) ===');
}

/**
 * ลบงานทดสอบที่ลงทะเบียนต่อจากของจริง 244 รายการสุดท้าย (2026-09-25 ผู้ใช้ขอ — ยืนยันแล้วว่าข้อมูลจริงมี
 * exactly 244 รายการ ของปีปัจจุบัน) หา Works ที่เลขทะเบียนปีปัจจุบันมีเลขลำดับ > 244 (เช่น "69-245" เป็นต้นไป)
 * ถือว่าเป็นข้อมูลทดสอบที่เกินมา ลบทั้ง Works + StatusHistory ที่ match แล้วปรับ Settings last_seq_<ปีเต็ม>
 * กลับเป็น 244 พอดี ให้การลงทะเบียนจริงครั้งถัดไปได้เลขทะเบียนต่อที่ 245 ตามที่ผู้ใช้ขอ
 *
 * รันเองจาก Editor เท่านั้น: รัน auditRecordsAfter244() ดู Log ยืนยันก่อนเสมอ แล้วค่อยรัน
 * deleteRecordsAfter244AndResetCounter() — รันซ้ำติดกันทันที (ไม่มีอะไรใหม่ค้าง) ปลอดภัย ไม่ลบซ้ำ/ไม่พังอะไร
 * แต่ "ไม่ idempotent ตลอดไป": ถ้ามีการลงทะเบียนงานจริงใหม่ (ได้เลข 245 เป็นต้นไป) เกิดขึ้น *หลัง* รันรอบแรกไปแล้ว
 * ห้ามรันฟังก์ชันนี้ซ้ำอีก เพราะเงื่อนไข ">244" จะไปจับงานจริงตัวใหม่นั้นด้วย (ทำครั้งเดียวตอนเคลียร์ของทดสอบเท่านั้น)
 */
function auditRecordsAfter244() {
  var ss = getSpreadsheet_();
  var year = String(getSetting_(ss, 'fiscal_year_current', String(getBuddhistYear_(now_()))));
  var shortYear = shortBuddhistYear_(year);
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var matched = works.filter(function (w) {
    var m = String(w.tracking_no || '').match(new RegExp('^' + shortYear + '-(\\d+)$'));
    return m && Number(m[1]) > 244;
  });
  var currentSeq = getSetting_(ss, 'last_seq_' + year, '0');
  Logger.log('Settings last_seq_' + year + ' ปัจจุบัน = ' + currentSeq);
  if (!matched.length) {
    Logger.log('ไม่พบงานที่เลขทะเบียนเกิน ' + shortYear + '-244 เลย — ไม่มีอะไรต้องลบ');
    return;
  }
  matched.forEach(function (w) {
    var hist = getHistoryForWork_(ss, w.work_id);
    Logger.log('tracking_no=' + w.tracking_no + ' | work_id=' + w.work_id +
      ' | ชื่อผลงาน="' + w.work_title + '" | หน่วยงาน="' + w.org_from + '"' +
      ' | เจ้าของ="' + (w.title_name || '') + (w.first_name || '') + ' ' + (w.last_name || '') + '"' +
      ' | created_by=' + w.created_by + ' | ประวัติ ' + hist.length + ' แถว (action: ' + hist.map(function (h) { return h.action; }).join(', ') + ')');
  });
  Logger.log('=== พบ ' + matched.length + ' รายการเกินเลข 244 — ตรวจสอบให้ครบก่อนรัน deleteRecordsAfter244AndResetCounter() ===');
}

function deleteRecordsAfter244AndResetCounter() {
  var ss = getSpreadsheet_();
  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var year = String(getSetting_(ss, 'fiscal_year_current', String(getBuddhistYear_(now_()))));
  var shortYear = shortBuddhistYear_(year);

  var works = readSheetAsObjects_(worksSheet);
  var toDelete = {};
  works.forEach(function (w) {
    var m = String(w.tracking_no || '').match(new RegExp('^' + shortYear + '-(\\d+)$'));
    if (m && Number(m[1]) > 244) toDelete[w.work_id] = w.tracking_no;
  });

  if (Object.keys(toDelete).length) {
    var worksHeaders = worksSheet.getRange(1, 1, 1, worksSheet.getLastColumn()).getValues()[0];
    var workIdColW = worksHeaders.indexOf('work_id') + 1;
    var deletedWorks = 0;
    for (var r = worksSheet.getLastRow(); r >= 2; r--) {
      var wid = worksSheet.getRange(r, workIdColW).getValue();
      if (toDelete[wid]) { Logger.log('ลบ Works แถว ' + r + ' (tracking_no=' + toDelete[wid] + ')'); worksSheet.deleteRow(r); deletedWorks++; }
    }

    var historyHeaders = historySheet.getRange(1, 1, 1, historySheet.getLastColumn()).getValues()[0];
    var workIdColH = historyHeaders.indexOf('work_id') + 1;
    var deletedHistory = 0;
    for (var r2 = historySheet.getLastRow(); r2 >= 2; r2--) {
      if (toDelete[historySheet.getRange(r2, workIdColH).getValue()]) { historySheet.deleteRow(r2); deletedHistory++; }
    }
    Logger.log('ลบ Works ' + deletedWorks + ' แถว, StatusHistory ' + deletedHistory + ' แถว (เลขทะเบียนเกิน ' + shortYear + '-244)');
  } else {
    Logger.log('ไม่พบงานที่เลขทะเบียนเกิน ' + shortYear + '-244 เลย — ไม่มีอะไรต้องลบ');
  }

  setSetting_(ss, 'last_seq_' + year, '244', 'เลขลำดับล่าสุดของปี ' + year + ' (ระบบเพิ่มอัตโนมัติ ห้ามแก้มือขณะมีคนใช้งาน)');
  Logger.log('=== ปรับ Settings last_seq_' + year + ' = 244 เรียบร้อย — งานถัดไปจะได้เลขทะเบียน ' + shortYear + '-245 ===');
}

/**
 * ลบงานทดสอบเลขทะเบียนลำดับที่ 245 พอดี (2026-10-06 ผู้ใช้ขอ — เกิดใหม่หลังรอบลบ >244 ไปแล้ว) ต่างจาก
 * deleteRecordsAfter244AndResetCounter() ตรงที่จับเฉพาะ "=245" เท่านั้น ไม่แตะ 246 เป็นต้นไป (เผื่อมีงานจริงใหม่
 * ไปแล้ว) รันเองจาก Editor: auditRecordSeq245() ดู Log ยืนยันก่อนเสมอ แล้วค่อยรัน deleteRecordSeq245()
 */
function auditRecordSeq245() {
  var ss = getSpreadsheet_();
  var year = String(getSetting_(ss, 'fiscal_year_current', String(getBuddhistYear_(now_()))));
  var shortYear = shortBuddhistYear_(year);
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var matched = works.filter(function (w) { return String(w.tracking_no || '') === shortYear + '-245'; });
  var currentSeq = getSetting_(ss, 'last_seq_' + year, '0');
  Logger.log('Settings last_seq_' + year + ' ปัจจุบัน = ' + currentSeq);
  if (!matched.length) {
    Logger.log('ไม่พบงานเลขทะเบียน ' + shortYear + '-245 — ไม่มีอะไรต้องลบ');
    return;
  }
  matched.forEach(function (w) {
    var hist = getHistoryForWork_(ss, w.work_id);
    Logger.log('tracking_no=' + w.tracking_no + ' | work_id=' + w.work_id +
      ' | ชื่อผลงาน="' + w.work_title + '" | หน่วยงาน="' + w.org_from + '"' +
      ' | เจ้าของ="' + (w.title_name || '') + (w.first_name || '') + ' ' + (w.last_name || '') + '"' +
      ' | created_by=' + w.created_by + ' | ประวัติ ' + hist.length + ' แถว (action: ' + hist.map(function (h) { return h.action; }).join(', ') + ')');
  });
  Logger.log('=== พบ ' + matched.length + ' รายการเลขทะเบียน ' + shortYear + '-245 — ตรวจสอบให้ครบก่อนรัน deleteRecordSeq245() ===');
}

function deleteRecordSeq245() {
  var ss = getSpreadsheet_();
  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var year = String(getSetting_(ss, 'fiscal_year_current', String(getBuddhistYear_(now_()))));
  var shortYear = shortBuddhistYear_(year);
  var targetTrackingNo = shortYear + '-245';

  var works = readSheetAsObjects_(worksSheet);
  var toDelete = {};
  works.forEach(function (w) { if (String(w.tracking_no || '') === targetTrackingNo) toDelete[w.work_id] = w.tracking_no; });

  if (!Object.keys(toDelete).length) {
    Logger.log('ไม่พบงานเลขทะเบียน ' + targetTrackingNo + ' — ไม่มีอะไรต้องลบ');
    return;
  }

  var worksHeaders = worksSheet.getRange(1, 1, 1, worksSheet.getLastColumn()).getValues()[0];
  var workIdColW = worksHeaders.indexOf('work_id') + 1;
  var deletedWorks = 0;
  for (var r = worksSheet.getLastRow(); r >= 2; r--) {
    var wid = worksSheet.getRange(r, workIdColW).getValue();
    if (toDelete[wid]) { Logger.log('ลบ Works แถว ' + r + ' (tracking_no=' + toDelete[wid] + ')'); worksSheet.deleteRow(r); deletedWorks++; }
  }

  var historyHeaders = historySheet.getRange(1, 1, 1, historySheet.getLastColumn()).getValues()[0];
  var workIdColH = historyHeaders.indexOf('work_id') + 1;
  var deletedHistory = 0;
  for (var r2 = historySheet.getLastRow(); r2 >= 2; r2--) {
    if (toDelete[historySheet.getRange(r2, workIdColH).getValue()]) { historySheet.deleteRow(r2); deletedHistory++; }
  }
  Logger.log('ลบ Works ' + deletedWorks + ' แถว, StatusHistory ' + deletedHistory + ' แถว (tracking_no=' + targetTrackingNo + ')');

  var currentSeq = Number(getSetting_(ss, 'last_seq_' + year, '0'));
  if (currentSeq === 245) {
    setSetting_(ss, 'last_seq_' + year, '244', 'เลขลำดับล่าสุดของปี ' + year + ' (ระบบเพิ่มอัตโนมัติ ห้ามแก้มือขณะมีคนใช้งาน)');
    Logger.log('=== ปรับ Settings last_seq_' + year + ' กลับเป็น 244 เรียบร้อย (245 คือลำดับล่าสุด) — งานถัดไปจะได้เลขทะเบียน ' + shortYear + '-245 ===');
  } else {
    Logger.log('=== ไม่ปรับ Settings last_seq_' + year + ' (ปัจจุบัน=' + currentSeq + ' มีงานเลขสูงกว่า 245 อยู่แล้ว ปรับกลับจะทำให้เลขทะเบียนซ้ำ) ===');
  }
}

/**
 * ลบงานทดสอบเลขทะเบียน "69-517" ตัวเดียว แล้วบังคับ Settings last_seq_<ปี> กลับเป็น 244 ให้งานถัดไปวิ่งต่อที่
 * 245 ตามที่ผู้ใช้ขอ (2026-10-06) — ก่อนบังคับ reset จะ audit หาว่ามีงานอื่นเลขเกิน 244 ค้างอยู่อีกหรือไม่
 * (กันเคสมีงานจริงใช้เลข 245+ ไปแล้ว ถ้า reset กลับ 244 จะทำให้ครั้งต่อไปออกเลขซ้ำ) ถ้าพบงานอื่นค้าง จะไม่ reset
 * ให้อัตโนมัติ แค่ log เตือนให้ตรวจเอง รันเองจาก Editor: auditRecordTrackingNo517() ดูก่อน แล้วค่อยรัน
 * deleteRecordTrackingNo517AndResetCounter()
 */
function auditRecordTrackingNo517() {
  var ss = getSpreadsheet_();
  var year = String(getSetting_(ss, 'fiscal_year_current', String(getBuddhistYear_(now_()))));
  var shortYear = shortBuddhistYear_(year);
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var matched = works.filter(function (w) { return String(w.tracking_no || '') === '69-517'; });
  var currentSeq = getSetting_(ss, 'last_seq_' + year, '0');
  Logger.log('Settings last_seq_' + year + ' ปัจจุบัน = ' + currentSeq);
  if (!matched.length) {
    Logger.log('ไม่พบงานเลขทะเบียน 69-517 — ไม่มีอะไรต้องลบ');
  } else {
    matched.forEach(function (w) {
      var hist = getHistoryForWork_(ss, w.work_id);
      Logger.log('tracking_no=' + w.tracking_no + ' | work_id=' + w.work_id +
        ' | ชื่อผลงาน="' + w.work_title + '" | หน่วยงาน="' + w.org_from + '"' +
        ' | เจ้าของ="' + (w.title_name || '') + (w.first_name || '') + ' ' + (w.last_name || '') + '"' +
        ' | created_by=' + w.created_by + ' | ประวัติ ' + hist.length + ' แถว (action: ' + hist.map(function (h) { return h.action; }).join(', ') + ')');
    });
  }
  var others = works.filter(function (w) {
    var m = String(w.tracking_no || '').match(new RegExp('^' + shortYear + '-(\\d+)$'));
    return m && Number(m[1]) > 244 && String(w.tracking_no || '') !== '69-517';
  });
  if (others.length) {
    Logger.log('=== คำเตือน: พบงานอื่นที่เลขทะเบียนเกิน ' + shortYear + '-244 อยู่ด้วย ' + others.length + ' รายการ: ' +
      others.map(function (w) { return w.tracking_no; }).join(', ') + ' — ถ้ายังมีงานพวกนี้ ห้าม reset counter กลับ 244 (จะออกเลขซ้ำ) ===');
  } else {
    Logger.log('=== ไม่มีงานอื่นเกิน ' + shortYear + '-244 ค้างอยู่ — reset counter กลับ 244 ได้ปลอดภัย ===');
  }
}

function deleteRecordTrackingNo517AndResetCounter() {
  var ss = getSpreadsheet_();
  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var year = String(getSetting_(ss, 'fiscal_year_current', String(getBuddhistYear_(now_()))));
  var shortYear = shortBuddhistYear_(year);

  var works = readSheetAsObjects_(worksSheet);
  var toDelete = {};
  works.forEach(function (w) { if (String(w.tracking_no || '') === '69-517') toDelete[w.work_id] = w.tracking_no; });

  if (Object.keys(toDelete).length) {
    var worksHeaders = worksSheet.getRange(1, 1, 1, worksSheet.getLastColumn()).getValues()[0];
    var workIdColW = worksHeaders.indexOf('work_id') + 1;
    var deletedWorks = 0;
    for (var r = worksSheet.getLastRow(); r >= 2; r--) {
      var wid = worksSheet.getRange(r, workIdColW).getValue();
      if (toDelete[wid]) { Logger.log('ลบ Works แถว ' + r + ' (tracking_no=' + toDelete[wid] + ')'); worksSheet.deleteRow(r); deletedWorks++; }
    }

    var historyHeaders = historySheet.getRange(1, 1, 1, historySheet.getLastColumn()).getValues()[0];
    var workIdColH = historyHeaders.indexOf('work_id') + 1;
    var deletedHistory = 0;
    for (var r2 = historySheet.getLastRow(); r2 >= 2; r2--) {
      if (toDelete[historySheet.getRange(r2, workIdColH).getValue()]) { historySheet.deleteRow(r2); deletedHistory++; }
    }
    Logger.log('ลบ Works ' + deletedWorks + ' แถว, StatusHistory ' + deletedHistory + ' แถว (tracking_no=69-517)');
  } else {
    Logger.log('ไม่พบงานเลขทะเบียน 69-517 — ไม่มีอะไรต้องลบ');
  }

  var remaining = readSheetAsObjects_(worksSheet);
  var others = remaining.filter(function (w) {
    var m = String(w.tracking_no || '').match(new RegExp('^' + shortYear + '-(\\d+)$'));
    return m && Number(m[1]) > 244;
  });
  if (others.length) {
    Logger.log('=== ไม่ reset Settings last_seq_' + year + ' (ยังมีงานเลขเกิน ' + shortYear + '-244 ค้างอยู่ ' + others.length +
      ' รายการ: ' + others.map(function (w) { return w.tracking_no; }).join(', ') + ' — reset ตอนนี้จะทำให้เลขทะเบียนซ้ำ ตรวจ/ลบให้หมดก่อนแล้วรันใหม่) ===');
  } else {
    setSetting_(ss, 'last_seq_' + year, '244', 'เลขลำดับล่าสุดของปี ' + year + ' (ระบบเพิ่มอัตโนมัติ ห้ามแก้มือขณะมีคนใช้งาน)');
    Logger.log('=== ปรับ Settings last_seq_' + year + ' = 244 เรียบร้อย — งานถัดไปจะได้เลขทะเบียน ' + shortYear + '-245 ===');
  }
}

/**
 * Login สำหรับเจ้าของผลงาน (2026-10-06, ดู OwnerAuth.gs) — รันครั้งเดียวจาก Editor บนชีตจริง: เพิ่มคอลัมน์
 * owner_login_code_hash ใน Works (reuse migrateAddWorksColumns_() เดิม — append header ถ้ายังไม่มี) +
 * สร้างชีตใหม่ OwnerSessions/OwnerLoginLog (idempotent ผ่าน ensureSheet_ — มีอยู่แล้วข้ามเฉย ๆ ไม่ทับข้อมูล)
 * ไม่ต้อง seed ข้อมูลใดๆ (รหัสผ่านใช้ tracking_no เป็นค่าเริ่มต้นโดยอัตโนมัติ ไม่ต้อง migrate ค่าเก่า)
 */
function migrateOwnerLoginFeature() {
  migrateAddWorksColumns_();
  var ss = getSpreadsheet_();
  ensureSheet_(ss, SHEET.OWNER_SESSIONS, SHEET_HEADERS[SHEET.OWNER_SESSIONS]);
  ensureSheet_(ss, SHEET.OWNER_LOGIN_LOG, SHEET_HEADERS[SHEET.OWNER_LOGIN_LOG]);
  Logger.log('=== migrateOwnerLoginFeature เสร็จ — เพิ่มคอลัมน์ owner_login_code_hash ใน Works + สร้างชีต OwnerSessions/OwnerLoginLog เรียบร้อย ===');
}

/**
 * "วันครบกำหนดแก้ไข" (2026-10-21, ข้อแก้ไขผู้บริหาร — ดู Actions.gs performStateTransition_) — รันครั้งเดียว
 * จาก Editor บนชีตจริง: เพิ่มคอลัมน์ revision_due_date ใน Works (reuse migrateAddWorksColumns_() เดิม)
 * ไม่มี underscore ต่อท้ายชื่อฟังก์ชันเจตนา (migrateAddWorksColumns_ เองมี _ ต่อท้าย จึงไม่ขึ้นใน dropdown
 * "เรียกใช้ฟังก์ชัน" ของ Apps Script Editor ให้เลือกรันตรงๆ ได้ — ต้องมี wrapper สาธารณะแบบนี้เสมอ ตาม
 * pattern เดียวกับ migrateOwnerLoginFeature()/migrateAddOrganizationMaster() ด้านล่าง) idempotent รันซ้ำได้
 */
function migrateAddRevisionDueDateColumn() {
  migrateAddWorksColumns_();
  Logger.log('=== migrateAddRevisionDueDateColumn เสร็จ — เพิ่มคอลัมน์ revision_due_date ใน Works เรียบร้อย (หรือมีอยู่แล้วข้ามไป) ===');
}

/**
 * สร้าง+seed ชีต OrganizationMaster (2026-10-07, ข้อมูลหน่วยงานเขตสุขภาพที่ 11 จาก Excel จริง — ดู
 * OrganizationMasterSeed.gs) + เพิ่มคอลัมน์ organization_id/organization_code ใน Works (reuse
 * migrateAddWorksColumns_() เดิม) รันครั้งเดียวจาก Editor บนชีตจริง idempotent — ถ้าชีตมีข้อมูลอยู่แล้วข้าม
 * การ seed ซ้ำ (เช็คจาก getLastRow เหมือน migrateAddMasterDataSheets_ เดิม)
 */
function migrateAddOrganizationMaster() {
  migrateAddWorksColumns_();
  var ss = getSpreadsheet_();
  var sheet = ensureSheet_(ss, SHEET.ORGANIZATION_MASTER, SHEET_HEADERS[SHEET.ORGANIZATION_MASTER]);
  if (sheet.getLastRow() > 1) {
    Logger.log('ชีต OrganizationMaster มีข้อมูลอยู่แล้ว (' + (sheet.getLastRow() - 1) + ' แถว) — ข้าม seed ซ้ำ');
    return;
  }
  var rows = getOrganizationMasterSeed_();
  // เขียนครั้งเดียวด้วย setValues() (ไม่ appendRow ทีละแถว — 877 แถว) ลำดับคอลัมน์ตรงกับ
  // SHEET_HEADERS[SHEET.ORGANIZATION_MASTER] อยู่แล้วตอนสร้างไฟล์ seed
  sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  Logger.log('=== seed OrganizationMaster สำเร็จ: ' + rows.length + ' หน่วยงาน (เขตสุขภาพที่ 11 เท่านั้น) ===');
}

/**
 * คณะกรรมการ relational ใหม่ (2026-11-18 — ดู CommitteeSetAdmin.gs/Register.gs) รันครั้งเดียวจาก Editor
 * บนชีตจริง: เพิ่มคอลัมน์ committee_set_id ใน Works (reuse migrateAddWorksColumns_() เดิม) wrapper สาธารณะ
 * ตาม pattern เดียวกับ migrateOwnerLoginFeature()/migrateAddRevisionDueDateColumn() ด้านบน (migrateAddWorksColumns_
 * มี _ ต่อท้ายจึงไม่ขึ้นใน dropdown ของ Editor) idempotent รันซ้ำได้
 */
function migrateAddCommitteeSetIdColumn() {
  migrateAddWorksColumns_();
  Logger.log('=== migrateAddCommitteeSetIdColumn เสร็จ — เพิ่มคอลัมน์ committee_set_id ใน Works เรียบร้อย (หรือมีอยู่แล้วข้ามไป) ===');
}

/**
 * Debug การค้นหาหน่วยงานในหน้ารับเอกสารใหม่ (2026-10-07 — ผู้ใช้รายงานว่าเลือก "สสจ." แล้วพิมพ์ "พังงา" ไม่เจอ)
 * รันจาก Editor แล้วดู Log ตามลำดับที่ผู้ใช้ขอ: ประเภทที่เลือก, จำนวน record ทั้งชีต, จำนวนหลัง filter ประเภท,
 * จำนวนหลัง filter คำค้น, ตัวอย่าง 5 รายการแรก — หา root cause ว่าเป็นที่ master ว่าง/type ไม่ตรง/search field
 * ผิด/normalize ผิด ตัวไหนกันแน่ ไม่เดา (ไม่มี "mapped master type" แยกต่างหาก เพราะ organization_type ใน
 * OrganizationMaster เก็บเป็นรูปย่อ "สสจ./สสอ./รพ.สต./รพศ./รพท./รพช." ตรงกับค่าที่ dropdown ส่งมาอยู่แล้วเป๊ะ
 * ไม่มีชั้น mapping คนละรูปแบบให้ไม่ตรงกัน — ยืนยันจากไฟล์ seed จริง ไม่ได้เดา)
 */
function diagnoseOrganizationSearch(organizationType, keyword) {
  organizationType = organizationType || 'สสจ.';
  keyword = keyword || 'พังงา';
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.ORGANIZATION_MASTER);
  if (!sheet) {
    Logger.log('=== ไม่พบชีต OrganizationMaster เลย — ยังไม่เคยรัน migrateAddOrganizationMaster() ===');
    return;
  }
  var all = readSheetAsObjects_(sheet);
  Logger.log('1) ประเภทที่เลือก (organization_type ที่ form ส่งมา): "' + organizationType + '"');
  Logger.log('2) คำค้น (keyword): "' + keyword + '"');
  Logger.log('3) จำนวน record ทั้งชีต OrganizationMaster (ทุกประเภทรวมกัน): ' + all.length);
  if (all.length === 0) {
    Logger.log('=== root cause ชัดเจน: ชีต OrganizationMaster ว่างเปล่า — ยังไม่เคยรัน migrateAddOrganizationMaster() (หรือรันไม่สำเร็จ) ให้รันฟังก์ชันนั้นก่อนแล้วค่อยลองใหม่ ===');
    return;
  }
  var distinctTypes = {};
  all.forEach(function (r) { distinctTypes[r.organization_type] = (distinctTypes[r.organization_type] || 0) + 1; });
  Logger.log('3.1) ประเภทที่มีอยู่จริงในชีต (แยกนับ): ' + JSON.stringify(distinctTypes));

  var afterType = all.filter(function (r) { return r.organization_type === organizationType && r.active; });
  Logger.log('4) จำนวนหลัง filter ประเภท "' + organizationType + '" (active เท่านั้น): ' + afterType.length);
  if (afterType.length === 0) {
    Logger.log('=== root cause ชัดเจน: ไม่มี record ประเภท "' + organizationType + '" เลยในชีต (เทียบ exact string ตรงๆ — ' +
      'ถ้าในชีตสะกด/เว้นวรรคต่างจากนี้แม้แต่นิดเดียว เช่น "สสจ" ไม่มีจุด จะไม่ตรง) ตรวจ distinct types ข้อ 3.1 ด้านบนว่าตรงกันเป๊ะหรือไม่ ===');
    return;
  }

  function norm(s) { return String(s || '').trim().toLowerCase(); }
  var kw = norm(keyword);
  var afterSearch = afterType.filter(function (r) {
    return norm(r.organization_name).indexOf(kw) !== -1 || norm(r.organization_full_name).indexOf(kw) !== -1 ||
      norm(r.district_name).indexOf(kw) !== -1 || norm(r.province_name).indexOf(kw) !== -1;
  });
  Logger.log('5) ค้นจาก field: organization_name, organization_full_name, district_name, province_name (ทั้ง 4 field ตามที่ระบุ)');
  Logger.log('6) จำนวนหลัง filter คำค้น "' + keyword + '": ' + afterSearch.length);
  Logger.log('7) ตัวอย่างผลลัพธ์ 5 รายการแรก: ' + JSON.stringify(afterSearch.slice(0, 5).map(function (r) {
    return { name: r.organization_name, fullName: r.organization_full_name, province: r.province_name, id: r.organization_id };
  })));

  if (afterSearch.length === 0) {
    Logger.log('=== root cause: มี record ประเภทนี้อยู่ (' + afterType.length + ' แห่ง) แต่ไม่มีแห่งไหนตรงคำค้น "' + keyword +
      '" เลยใน 4 field ข้างต้น — ตรวจการสะกดคำค้น หรือดูรายชื่อทั้งหมดประเภทนี้: ' +
      afterType.map(function (r) { return r.organization_name; }).join(', ') + ' ===');
  } else {
    Logger.log('=== เจอผลลัพธ์ตรงตามคาด ' + afterSearch.length + ' รายการ — ถ้าหน้าเว็บจริงยังไม่ขึ้น suggestion ปัญหาน่าจะอยู่ฝั่ง frontend (REG_ORG_LOOKUP_ ที่ฝังมาไม่ตรงกับที่ query นี้ใช้ — ลองโหลดหน้าใหม่/เช็ค cache) ไม่ใช่ที่ข้อมูล/การค้นหาฝั่ง server ===');
  }
}

var OWNER_LOGIN_SMOKE_TEST_MARKER_ = 'OWNER_LOGIN_SMOKE_TEST_RECORD_DO_NOT_KEEP';
var OWNER_LOGIN_SMOKE_TEST_MARKER_2_ = 'OWNER_LOGIN_SMOKE_TEST_RECORD_2_DO_NOT_KEEP';

/**
 * สร้างงานทดสอบ 1 รายการไว้ทดสอบ Login เจ้าของผลงานจริงบนเว็บแบบ end-to-end (2026-10-06, ผู้ใช้ขอหลัง
 * migrateOwnerLoginFeature()) — รันจาก Editor ครั้งเดียว แล้วลองล็อกอินที่หน้าเว็บจริงด้วย:
 *   Username: ทดสอบล็อกอิน999
 *   Password: 99-999
 * ใช้ nextTrackingNo_/generateUniqueQrToken_/getFirstActiveStation_ ชุดเดียวกับ registerNewWork_ จริงทุก
 * ประการ (ไม่ข้าม sequence จริง กันเลขทะเบียนชนกัน) ทำเสร็จแล้วรัน deleteOwnerLoginSmokeTestRecord() ทิ้งทันที
 */
function createOwnerLoginSmokeTestRecord() {
  var ss = getSpreadsheet_();
  var station = getFirstActiveStation_(ss);
  var trackingNo = nextTrackingNo_(ss);
  var qrToken = generateUniqueQrToken_(ss);
  var workId = Utilities.getUuid();
  var nowTs = now_();

  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  appendRowByHeader_(worksSheet, SHEET_HEADERS[SHEET.WORKS], {
    work_id: workId, tracking_no: trackingNo, qr_token: qrToken,
    citizen_id_last4: '', citizen_id_encrypted: '', citizen_id_hash: '',
    title_name: 'นาย', first_name: 'ทดสอบล็อกอิน999', last_name: 'ห้ามลบขณะทดสอบ',
    position: 'ทดสอบ', current_level: '', requested_level: '', work_type: 'ทดสอบ',
    work_title: OWNER_LOGIN_SMOKE_TEST_MARKER_, org_from: 'หน่วยงานทดสอบ (ลบได้ทันที)',
    phone: '', email: '', cover_image_url: '', received_date: nowTs,
    current_station_key: station.station_key, current_status_public: station.public_status,
    handoff_pending: false, current_owner_org: station.org,
    current_handler_name: 'ระบบทดสอบ', updated_at: nowTs, next_step_text: '',
    created_by: 'system-smoke-test', created_at: nowTs,
    position_no: 'TEST-0', medical_domain: '', medical_specialty: '', province: 'สุราษฎร์ธานี',
    specialty: '', committee_code: '',
    owner_login_code_hash: hashOwnerLoginCode_('99-999'),
  });

  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  appendRowByHeader_(historySheet, SHEET_HEADERS[SHEET.STATUS_HISTORY], {
    history_id: Utilities.getUuid(), work_id: workId, tracking_no: trackingNo, action: 'registered',
    from_station: '', to_station: station.station_key, from_org: '', to_org: station.org,
    action_by: 'system-smoke-test', action_by_org: 'ทดสอบ', action_date: nowTs,
    note: '', revision_reasons: '', revision_due_date: '', attachment_url: '', created_at: nowTs,
  });

  Logger.log('=== สร้างงานทดสอบสำเร็จ: tracking_no=' + trackingNo + ' work_id=' + workId + ' ===');
  Logger.log('ทดสอบที่หน้าเว็บจริง (หน้าแรก) ด้วย Username: ทดสอบล็อกอิน999  /  Password: 99-999');
  Logger.log('ทดสอบเสร็จแล้ว รัน deleteOwnerLoginSmokeTestRecord() ทันทีเพื่อลบทิ้ง');
}

/**
 * งานทดสอบ "อีกคน" ไว้ทดสอบว่า owner A เปิดข้อมูลของ owner B ไม่ได้ (ข้อ 9 ของสเปก, 2026-10-07 ผู้ใช้ขอ) —
 * ข้อมูลทดสอบล้วนๆ เหมือน createOwnerLoginSmokeTestRecord() ทุกประการ แค่คนละชื่อ/รหัส ไม่ใช่ข้อมูลจริงของใคร
 *   Username: ทดสอบล็อกอินสอง888
 *   Password: 88-888
 */
function createOwnerLoginSmokeTestRecord2() {
  var ss = getSpreadsheet_();
  var station = getFirstActiveStation_(ss);
  var trackingNo = nextTrackingNo_(ss);
  var qrToken = generateUniqueQrToken_(ss);
  var workId = Utilities.getUuid();
  var nowTs = now_();

  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  appendRowByHeader_(worksSheet, SHEET_HEADERS[SHEET.WORKS], {
    work_id: workId, tracking_no: trackingNo, qr_token: qrToken,
    citizen_id_last4: '', citizen_id_encrypted: '', citizen_id_hash: '',
    title_name: 'นาง', first_name: 'ทดสอบล็อกอินสอง888', last_name: 'ห้ามลบขณะทดสอบ2',
    position: 'ทดสอบ', current_level: '', requested_level: '', work_type: 'ทดสอบ',
    work_title: OWNER_LOGIN_SMOKE_TEST_MARKER_2_, org_from: 'หน่วยงานทดสอบ (ลบได้ทันที)',
    phone: '', email: '', cover_image_url: '', received_date: nowTs,
    current_station_key: station.station_key, current_status_public: station.public_status,
    handoff_pending: false, current_owner_org: station.org,
    current_handler_name: 'ระบบทดสอบ', updated_at: nowTs, next_step_text: '',
    created_by: 'system-smoke-test', created_at: nowTs,
    position_no: 'TEST-1', medical_domain: '', medical_specialty: '', province: 'สุราษฎร์ธานี',
    specialty: '', committee_code: '',
    owner_login_code_hash: hashOwnerLoginCode_('88-888'),
  });

  var historySheet2 = ss.getSheetByName(SHEET.STATUS_HISTORY);
  appendRowByHeader_(historySheet2, SHEET_HEADERS[SHEET.STATUS_HISTORY], {
    history_id: Utilities.getUuid(), work_id: workId, tracking_no: trackingNo, action: 'registered',
    from_station: '', to_station: station.station_key, from_org: '', to_org: station.org,
    action_by: 'system-smoke-test', action_by_org: 'ทดสอบ', action_date: nowTs,
    note: '', revision_reasons: '', revision_due_date: '', attachment_url: '', created_at: nowTs,
  });

  Logger.log('=== สร้างงานทดสอบ "คนที่ 2" สำเร็จ: tracking_no=' + trackingNo + ' work_id=' + workId + ' ===');
  Logger.log('ทดสอบที่หน้าเว็บจริง ด้วย Username: ทดสอบล็อกอินสอง888  /  Password: 88-888');
  Logger.log('ใช้ทดสอบว่า session ของคนนี้เปิดดูข้อมูลของ "ทดสอบล็อกอิน999" (คนแรก) ไม่ได้ และกลับกัน');
  Logger.log('ทดสอบเสร็จแล้ว รัน deleteOwnerLoginSmokeTestRecord() ครั้งเดียวลบทั้ง 2 คนพร้อมกัน');
}

/** ลบงานทดสอบที่สร้างจาก createOwnerLoginSmokeTestRecord()/createOwnerLoginSmokeTestRecord2() ทั้งหมดในครั้ง
 *  เดียว — จับคู่ด้วย work_title marker เฉพาะ (ชื่อนี้แทบเป็นไปไม่ได้ที่จะชนกับงานจริง) ลบทั้ง Works +
 *  StatusHistory + session ที่อาจสร้างไว้ตอนทดสอบ login */
function deleteOwnerLoginSmokeTestRecord() {
  var ss = getSpreadsheet_();
  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);

  var works = readSheetAsObjects_(worksSheet);
  var toDelete = {};
  works.forEach(function (w) {
    if (w.work_title === OWNER_LOGIN_SMOKE_TEST_MARKER_ || w.work_title === OWNER_LOGIN_SMOKE_TEST_MARKER_2_) toDelete[w.work_id] = w.tracking_no;
  });

  if (!Object.keys(toDelete).length) {
    Logger.log('ไม่พบงานทดสอบ (marker: ' + OWNER_LOGIN_SMOKE_TEST_MARKER_ + ' หรือ ' + OWNER_LOGIN_SMOKE_TEST_MARKER_2_ + ') — ไม่มีอะไรต้องลบ');
    return;
  }

  var worksHeaders = worksSheet.getRange(1, 1, 1, worksSheet.getLastColumn()).getValues()[0];
  var workIdColW = worksHeaders.indexOf('work_id') + 1;
  for (var r = worksSheet.getLastRow(); r >= 2; r--) {
    var wid = worksSheet.getRange(r, workIdColW).getValue();
    if (toDelete[wid]) { Logger.log('ลบ Works แถว ' + r + ' (tracking_no=' + toDelete[wid] + ')'); worksSheet.deleteRow(r); }
  }

  var historyHeaders = historySheet.getRange(1, 1, 1, historySheet.getLastColumn()).getValues()[0];
  var workIdColH = historyHeaders.indexOf('work_id') + 1;
  for (var r2 = historySheet.getLastRow(); r2 >= 2; r2--) {
    if (toDelete[historySheet.getRange(r2, workIdColH).getValue()]) historySheet.deleteRow(r2);
  }

  var sessionsSheet = ss.getSheetByName(SHEET.OWNER_SESSIONS);
  if (sessionsSheet) {
    var sessionRows = readSheetAsObjects_(sessionsSheet);
    var sessHeaders = sessionsSheet.getRange(1, 1, 1, sessionsSheet.getLastColumn()).getValues()[0];
    var workIdColS = sessHeaders.indexOf('work_id') + 1;
    for (var r3 = sessionsSheet.getLastRow(); r3 >= 2; r3--) {
      if (toDelete[sessionsSheet.getRange(r3, workIdColS).getValue()]) sessionsSheet.deleteRow(r3);
    }
  }

  Logger.log('=== ลบงานทดสอบ Login เจ้าของผลงาน + session ที่เกี่ยวข้องเรียบร้อย ===');
}

/**
 * ซ่อมชีต Works กรณี header เพี้ยน (ช่องว่างไม่มีชื่อแทรกกลาง เลื่อน header คอลัมน์ถัดไปผิดตำแหน่ง) — เกิดจาก
 * migrateAddWorksColumns_() รุ่นก่อน 2026-10-06 ใช้ sheet.getLastColumn() ตรงๆ (นับรวมแถวข้อมูลที่อาจยาวเกิน
 * header จริงถ้ามีการเขียนคอลัมน์ใหม่ก่อน migrate) **ต้องลบแถวข้อมูลที่ทำให้คอลัมน์ยาวเกิน header ออกก่อนเสมอ**
 * (เช่น รัน deleteOwnerLoginSmokeTestRecord() ก่อน) แล้วค่อยรันตัวนี้ ปลอดภัย: ลบเฉพาะคอลัมน์ที่ header ว่าง
 * "และ" ข้อมูลทุกแถวว่างสนิทเท่านั้น ถ้าคอลัมน์ไหน header ว่างแต่มีข้อมูลจริงอยู่ จะไม่ลบ แค่ log เตือน
 */
function repairWorksGhostColumns() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.WORKS);
  var lastCol = sheet.getLastColumn();
  var lastRow = sheet.getLastRow();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  var ghostCols = [];
  for (var c = 0; c < headers.length; c++) {
    if (!headers[c]) ghostCols.push(c + 1); // ตำแหน่งคอลัมน์แบบ 1-based
  }
  if (!ghostCols.length) {
    Logger.log('ไม่พบคอลัมน์ header ว่างเลย — ชีต Works ปกติดี ไม่ต้องซ่อมอะไร');
    return;
  }
  Logger.log('พบคอลัมน์ header ว่าง ' + ghostCols.length + ' คอลัมน์ ที่ตำแหน่ง: ' + ghostCols.join(', '));

  ghostCols.sort(function (a, b) { return b - a; }).forEach(function (col) { // ลบขวาไปซ้าย กันเลขคอลัมน์เลื่อน
    var isEmpty = true;
    if (lastRow >= 2) {
      var colValues = sheet.getRange(2, col, lastRow - 1, 1).getValues();
      isEmpty = colValues.every(function (row) { return row[0] === '' || row[0] === null; });
    }
    if (isEmpty) {
      sheet.deleteColumn(col);
      Logger.log('ลบคอลัมน์ว่างที่ตำแหน่ง ' + col + ' เรียบร้อย (ไม่มีข้อมูลจริงอยู่ในคอลัมน์นี้เลยทุกแถว)');
    } else {
      Logger.log('=== คำเตือน: คอลัมน์ ' + col + ' header ว่างแต่มีข้อมูลอยู่จริง — ไม่ลบอัตโนมัติ ตรวจสอบเองก่อน (อาจมีข้อมูลสำคัญ) ===');
    }
  });

  var newHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  Logger.log('=== header หลังซ่อม: ' + newHeaders.join(' | ') + ' ===');
}

/**
 * เทียบ header จริงบนชีต Works ทีละคอลัมน์กับที่โค้ดคาดไว้ (SHEET_HEADERS[SHEET.WORKS]) — ใช้หา "เหลื่อม
 * ตำแหน่ง" ตรงๆ (2026-10-06, หลัง repairWorksGhostColumns() แล้วยัง owner_login_code_hash อ่านค่าไม่เจออยู่ดี
 * ต้องดูตำแหน่งจริงเทียบกันทีละคอลัมน์ถึงจะฟันธงได้) รันจาก Editor แล้วส่งเฉพาะบรรทัดที่มี "ไม่ตรงกัน" +
 * บรรทัดสรุปตำแหน่ง owner_login_code_hash กลับมา
 */
function diagnoseWorksColumnAlignment() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SHEET.WORKS);
  var lastCol = sheet.getLastColumn();
  var liveHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var codeHeaders = SHEET_HEADERS[SHEET.WORKS];

  Logger.log('ความยาว header จริงบนชีต: ' + liveHeaders.length + ' | ความยาวตาม SHEET_HEADERS ในโค้ด: ' + codeHeaders.length);

  var liveIdx = liveHeaders.indexOf('owner_login_code_hash');
  var codeIdx = codeHeaders.indexOf('owner_login_code_hash');
  Logger.log('owner_login_code_hash: อยู่คอลัมน์ที่ (1-based) จริงบนชีต = ' + (liveIdx + 1) + ' | โค้ดคาดว่าควรอยู่คอลัมน์ที่ = ' + (codeIdx + 1));

  var maxLen = Math.max(liveHeaders.length, codeHeaders.length);
  var mismatchCount = 0;
  for (var i = 0; i < maxLen; i++) {
    var liveH = liveHeaders[i] || '(ไม่มี)';
    var codeH = codeHeaders[i] || '(ไม่มี)';
    if (liveH !== codeH) {
      mismatchCount++;
      Logger.log('คอลัมน์ ' + (i + 1) + ': ชีตจริง="' + liveH + '" | โค้ดคาดไว้="' + codeH + '"  <<< ไม่ตรงกัน');
    }
  }
  Logger.log('=== พบจุดไม่ตรงกันทั้งหมด ' + mismatchCount + ' คอลัมน์ (0 = เรียงตรงกันสมบูรณ์) ===');
}

/**
 * 2026-12-02 — BUG FIX "เลขตำแหน่งเดิม แสดงเป็นแก้ไข 2 เดือน": ผู้ใช้รัน diagnoseWorksColumnAlignment() ยืนยันแล้ว
 * ว่าคอลัมน์ 29 บนชีตจริง (position_no) ตรงกับที่โค้ด (ก่อนแก้ updateWorkRow_, Utils.gs) คาดว่าเป็น
 * evaluation_result — ทุก transition ที่มีผลการพิจารณา (s7_s7_1/s7_2/s7_3/s7_4, s9_4_s10_pass/fail) เขียนทับ
 * position_no ของงานนั้นด้วยข้อความผลการพิจารณามาตลอด (ไม่ใช่ position_no ทุกงาน — เฉพาะงานที่เคยผ่านขั้นตอนที่ 7
 * มาแล้วเท่านั้น) ฟังก์ชันนี้ READ-ONLY ล้วนๆ (Logger.log อย่างเดียว ไม่มี setValue ที่ไหนเลย) หาว่างานไหนเข้าข่าย
 * ต้องสงสัยจริง (position_no ปัจจุบันตรงกับคำที่เป็นไปได้ของผลการพิจารณาเป๊ะ — ค่า position_no ที่เจ้าหน้าที่กรอก
 * จริงไม่มีทางตรงคำเหล่านี้โดยบังเอิญ) รันจาก Editor แล้วส่ง Log กลับมาก่อนตัดสินใจว่าจะกู้/แก้ข้อมูลย้อนหลังอย่างไร
 * (ตามที่ระบุ "ห้ามแก้ไขข้อมูลย้อนหลังโดยไม่ได้รับอนุญาต" — ฟังก์ชันนี้แค่หา ไม่แก้)
 */
function diagnosePositionNoCorruption() {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var suspectValues = ['ผ่าน', 'ไม่ผ่าน', 'แก้ไข 2 เดือน', 'แก้ไข 6 เดือน'];
  var affected = works.filter(function (w) { return suspectValues.indexOf(String(w.position_no || '').trim()) !== -1; });

  Logger.log('ตรวจทั้งหมด ' + works.length + ' งาน — พบ position_no ตรงกับคำผลการพิจารณา (ต้องสงสัยว่าเคยถูกเขียนทับ) ' + affected.length + ' รายการ');
  affected.forEach(function (w) {
    Logger.log('work_id=' + w.work_id + ' | tracking_no=' + w.tracking_no + ' | ชื่อ=' + w.first_name + ' ' + w.last_name +
      ' | position_no ปัจจุบัน (ต้องสงสัย)="' + w.position_no + '"' +
      ' | evaluation_result คอลัมน์จริง="' + w.evaluation_result + '"' +
      ' | current_station_key=' + w.current_station_key);
  });
  Logger.log('=== จบรายการ (' + affected.length + ' รายการ) — ไม่มีการแก้ไขข้อมูลใดๆ จากฟังก์ชันนี้ ===');
}

/**
 * 2026-12-02 — ผู้ใช้รัน diagnosePositionNoCorruption() แล้วยืนยันรายการที่ได้รับผลกระทบจริง 18 รายการ (298 งาน)
 * และสั่งให้ "เคลียร์เป็นว่างทั้ง 18 รายการ" (เลือกตัวเลือกที่แนะนำไว้ — ไม่มีทางกู้ค่าเดิมจาก AuditLog/backup ใดๆ
 * ได้เลย เพราะ position_no ไม่เคย log การเปลี่ยนแปลงมาก่อน) ฟังก์ชันนี้แก้ไขข้อมูลจริง (ตามที่ได้รับอนุญาตแล้ว
 * เท่านั้น) — เขียน work_id ตายตัวทั้ง 18 รายการจาก Log รอบนั้นตรงๆ (ไม่ re-scan ด้วย suspectValues ซ้ำ กันพลาดถ้า
 * มีงานใหม่เข้าเงื่อนไขเดียวกันโดยไม่ตั้งใจหลัง Log ถูกบันทึกไว้) ตั้ง position_no='' ทุกแถว + เขียน AuditLog
 * 'fix_position_no_corruption' ต่องานเก็บค่าเดิม (ที่ผิด) ไว้เป็นหลักฐานว่าเคยเป็นอะไรมาก่อนแก้ ไม่ลบ/แก้ field
 * อื่นใดเลย (evaluation_result/current_station_key ไม่ถูกแตะ) รันจาก Editor ครั้งเดียว แล้วดู Log ยืนยันผล
 */
function repairPositionNoCorruption() {
  var ss = getSpreadsheet_();
  var affectedWorkIds = [
    'a7ad51bb-ba13-4d94-8935-2085b500f75f', // 69-250 นภสร ทุมเพ็ญ
    'fb77dbfc-769b-4a78-b68b-8efd0f9b0e7e', // 69-252 ทดสอบ3
    'c8f08d38-ac9f-4fd8-abc4-1dcc0be97b15', // 69-254 TEST-9999
    'b339bcd5-7f08-4f4e-ac50-490beba88efd', // 69-255 ทดสอบ5
    'c0e4df98-e07a-4eff-ad3a-d0ceee3c616c', // 69-256 ทดสอบ6
    '6baa82d4-19f0-4375-af92-1d74f3e415ee', // 69-257 ทดสอบ7
    '543d70b6-3b90-4825-90fc-a1cb4e049e49', // 69-265 ทดสอบ15
    '7e80cca5-3cbe-43a3-9cbc-bdc2b71a7b1f', // 69-269 3ทดสอบ
    '8781e78a-ba13-4db0-a5fe-09b4b48d1e92', // 69-273 7ทดสอบ
    '2553d764-75dc-4574-8e39-e31839c5c8f3', // 69-274 8ทดสอบ
    'ef24aa12-5181-4820-9a7e-e93613990a7f', // 69-275 9ทดสอบ
    '54a91a22-0dad-45ec-88ec-e41ebe354a16', // 69-276 10ทดสอบ
    '4105884b-bf4e-43be-a338-21e29478b0c9', // 69-277 11ทดสอบ
    '10fa3e1c-f738-48d9-8122-ac8c9e2fade6', // 69-278 12ทดสอบ
    '741d9489-a830-4a51-a1da-de0a76cf08eb', // 69-279 13ทดสอบ
    '8bb87b12-1973-400a-b42b-066dc51a07bb', // 69-283 ทดสอบ18
    'a7eb6a89-0cf5-48ac-bc81-7bc2833b0512', // 69-284 ทดสอบ19
    '2dc7b9d8-6cdd-438f-854c-3e5d88d99769', // 69-285 ทดสอบ20
  ];

  var ss2 = ss; // alias กันสับสนกับ loop ด้านใน (ไม่มีผลต่างจริง — GAS ไม่มีปัญหา closure ตรงนี้)
  var fixedCount = 0;
  affectedWorkIds.forEach(function (workId) {
    var work = findWorkById_(ss2, workId);
    if (!work) { Logger.log('ไม่พบ work_id=' + workId + ' (ข้ามไป — อาจถูกลบไปแล้ว)'); return; }
    var oldValue = work.position_no;
    updateWorkRow_(ss2, workId, { position_no: '' });
    writeAuditLog_('system_repair', 'fix_position_no_corruption', workId, 'position_no', oldValue, '');
    Logger.log('เคลียร์แล้ว: work_id=' + workId + ' (tracking_no=' + work.tracking_no + ') เดิม="' + oldValue + '" -> ""');
    fixedCount++;
  });
  Logger.log('=== เคลียร์ position_no สำเร็จ ' + fixedCount + ' / ' + affectedWorkIds.length + ' รายการ ===');
}

/**
 * วินิจฉัยว่าทำไม login เจ้าของผลงานล้มเหลว (2026-10-06 ผู้ใช้เจอข้อความ "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"
 * ตอนทดสอบจริง) ตรวจทุกจุดที่เป็นไปได้: คอลัมน์ owner_login_code_hash มีจริงในแถว header หรือยัง (ถ้า migrate
 * ไม่ทัน/ไม่ครบ ค่าที่เขียนไว้จะ "หาย" ตอนอ่านกลับ เพราะ readSheetAsObjects_ อ่าน header จากแถวจริงของชีต
 * ไม่ใช่จากค่าคงที่ในโค้ด) + งานทดสอบมีอยู่จริงหรือไม่ + searchPublicRecordsByName_ หาเจอไหม + เทียบรหัสผ่าน
 * 99-999 ผ่านจริงไหม รันจาก Editor แล้วดู Log ทั้งหมด
 */
function diagnoseOwnerLoginSmokeTest() {
  var ss = getSpreadsheet_();
  var worksSheet = ss.getSheetByName(SHEET.WORKS);
  var liveHeaders = worksSheet.getRange(1, 1, 1, worksSheet.getLastColumn()).getValues()[0];
  var hasCodeColumn = liveHeaders.indexOf('owner_login_code_hash') !== -1;
  Logger.log('1) คอลัมน์ owner_login_code_hash อยู่ในแถว header จริงของชีต Works หรือไม่: ' + hasCodeColumn +
    (hasCodeColumn ? '' : '  <-- ยังไม่มี! ต้องรัน migrateAddWorksColumns_() หรือ migrateOwnerLoginFeature() ก่อน แล้วค่อยสร้างงานทดสอบใหม่'));

  Logger.log('2) ชีต OwnerSessions มีอยู่จริงหรือไม่: ' + !!ss.getSheetByName(SHEET.OWNER_SESSIONS));
  Logger.log('3) ชีต OwnerLoginLog มีอยู่จริงหรือไม่: ' + !!ss.getSheetByName(SHEET.OWNER_LOGIN_LOG));

  var works = readSheetAsObjects_(worksSheet);
  var testWork = works.filter(function (w) { return w.work_title === OWNER_LOGIN_SMOKE_TEST_MARKER_; })[0];
  if (!testWork) {
    Logger.log('4) ไม่พบงานทดสอบเลย (marker: ' + OWNER_LOGIN_SMOKE_TEST_MARKER_ + ') — ยังไม่ได้รัน createOwnerLoginSmokeTestRecord() หรือรันไม่สำเร็จ');
    return;
  }
  Logger.log('4) พบงานทดสอบ: work_id=' + testWork.work_id + ' tracking_no=' + testWork.tracking_no +
    ' first_name="' + testWork.first_name + '" last_name="' + testWork.last_name + '"');
  Logger.log('5) ค่า owner_login_code_hash ที่อ่านกลับได้จริง: "' + (testWork.owner_login_code_hash || '(ว่าง/อ่านไม่เจอ)') + '"');

  var candidates = searchPublicRecordsByName_(ss, 'ทดสอบล็อกอิน999');
  Logger.log('6) searchPublicRecordsByName_("ทดสอบล็อกอิน999") เจอ ' + candidates.length + ' รายการ: ' +
    candidates.map(function (w) { return w.tracking_no; }).join(', '));

  var verify99999 = verifyOwnerLoginCode_(testWork, '99-999');
  Logger.log('7) verifyOwnerLoginCode_(งานทดสอบ, "99-999") ผ่านหรือไม่: ' + verify99999 +
    (verify99999 ? '' : '  <-- ถ้า false ทั้งที่ข้อ 5 มีค่า hash ปกติ แปลว่า hash ไม่ตรง (สร้างซ้ำหลาย record?) ถ้าข้อ 5 ว่าง แปลว่าโดนปัญหาข้อ 1'));
  Logger.log('=== จบการวินิจฉัย — ดูผลข้อ 1-7 ด้านบนเพื่อหาสาเหตุ ===');
}
