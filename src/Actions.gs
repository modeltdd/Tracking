/**
 * สแกน QR รับงาน + ปุ่ม Action บนสถานะงาน (docs/DESIGN.md ลำดับพัฒนา #4, ตาราง 3.2)
 * ปุ่ม Action แทน dropdown สถานะ — server ตรวจสิทธิ์/workflow guard ทุกครั้ง (ห้ามเชื่อ client)
 *
 * เงื่อนไข "เจ้าของงานปัจจุบัน" (isOwnerActive) ตีความว่า current_owner_org ตรงหน่วยงานผู้ใช้
 * และ handoff_pending=false (เอกสารอยู่ในมือจริง ไม่ใช่ระหว่างส่ง/รอส่งมอบ) — กันกดปุ่มระหว่างเอกสารลอยอยู่กลางทาง
 */

/** action ที่ Admin เท่านั้นกดได้ (ตาราง 3.2) */
var ACTIONS_ADMIN_ONLY_ = { closed: true, reassigned: true };

/** สีปุ่มตามความหนักเบาของผลลัพธ์ */
var ACTION_BUTTON_VARIANT_ = {
  more_info: 'secondary',
  terminated: 'danger',
  closed: 'danger',
  reassigned: 'secondary',
};

/**
 * คำนวณ action "อรรถประโยชน์" (utility) ที่ผู้ใช้คนนี้กดได้จริงกับงานนี้ ณ ขณะนี้ — แยกจากปุ่ม state
 * transition หลัก (ดู computeEligibleTransitions_) เพราะ action พวกนี้ไม่ย้าย state ตาม workflow
 * (more_info/terminated) หรือเป็น Admin override ที่ไม่ผูกกับ state ใดเป็นการเฉพาะ (closed/reassigned)
 * ต้องเรียกซ้ำฝั่ง server ก่อนบันทึกทุกครั้ง (ห้ามเชื่อค่าจาก client)
 */
function computeEligibleActions_(work, station, user) {
  var isTerminal = TERMINAL_STATUSES_.indexOf(work.current_status_public) !== -1;
  var isAdmin = user.role === 'Admin';
  var isOwnerActive = !isTerminal && !work.handoff_pending && work.current_owner_org === user.organization;

  var list = [];
  if (isOwnerActive) list.push('more_info', 'terminated');
  if (isAdmin && !isTerminal) list.push('closed', 'reassigned');
  return list;
}

/**
 * คำนวณ "ปุ่มเปลี่ยนสถานะ" (state transition) ที่ผู้ใช้คนนี้กดได้จริงกับงานนี้ ณ ขณะนี้ — โมเดล 24-state
 * (WorkflowStates/WorkflowTransitions, 2026-09-08) แทนที่กลไก forwarded/received เดิม รองรับแตกสาย
 * (1 state ไปได้หลายทาง เช่น state 7: ผ่าน/ไม่ผ่าน/แก้ไข 2 เดือน/แก้ไข 6 เดือน)
 * ต้องเรียกซ้ำฝั่ง server ก่อนบันทึกทุกครั้ง (ห้ามเชื่อค่าจาก client)
 */
function computeEligibleTransitions_(ss, work, stateDef, user) {
  var isTerminal = TERMINAL_STATUSES_.indexOf(work.current_status_public) !== -1;
  if (isTerminal || !stateDef) return [];
  var isAdmin = user.role === 'Admin';
  var isResponsible = user.organization === resolveResponsibleOrg_(stateDef, work);
  if (!isAdmin && !isResponsible) return [];

  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS));
  return transitions.filter(function (t) {
    return t.active && t.from_state === work.current_station_key;
  });
}

/**
 * ประมวลผล state transition ที่ส่งมาจากฟอร์ม (e.parameter.transition_id) — ตรวจสิทธิ์ซ้ำกับ
 * computeEligibleTransitions_ เสมอ (ห้ามเชื่อ client), อัปเดต Works + StatusHistory (action='transition')
 * คืน { ok:true, work_id, to_station } หรือ { ok:false, errors:[...], work }
 */
function performStateTransition_(ss, user, e) {
  var p = (e && e.parameter) || {};
  var workId = String(p.work_id || '').trim();
  var transitionId = String(p.transition_id || '').trim();
  var note = String(p.note || '').trim();

  var work = findWorkById_(ss, workId);
  if (!work) return { ok: false, errors: ['ไม่พบงานที่ระบุ'] };

  var stationsMap = getStationsMap_(ss);
  var stateDef = stationsMap[work.current_station_key];
  var eligible = computeEligibleTransitions_(ss, work, stateDef, user);
  var transition = null;
  for (var i = 0; i < eligible.length; i++) {
    if (eligible[i].transition_id === transitionId) { transition = eligible[i]; break; }
  }
  if (!transition) {
    return { ok: false, errors: ['ไม่สามารถทำรายการนี้ได้ — สิทธิ์ไม่ตรงหรือสถานะของงานเปลี่ยนไปแล้ว กรุณาสแกนใหม่'], work: work };
  }
  if (transition.requires_note && !note) {
    return { ok: false, errors: ['กรุณาระบุหมายเหตุ'], work: work };
  }

  // 2026-11-03 (หน้า Staff "Workflow เดียว" ใหม่ — renderStaffWorkflowTable_, Views.gs) — รองรับให้เจ้าหน้าที่
  // เลือก "วันที่ดำเนินการ" เองได้ตอนกดเปลี่ยนสถานะ (ของจริงอาจเกิดก่อนวันที่กดบันทึกในระบบ) ไม่บังคับ ถ้าไม่ส่ง
  // action_date มา (ทุก caller เดิม เช่นหน้าสแกน QR) ใช้ now() เหมือนเดิมทุกประการ — เขียนลง StatusHistory.action_date
  // เท่านั้น ไม่กระทบ Works.updated_at (ยังเป็นเวลาบันทึกจริงเสมอ ผ่าน updateWorkRow_ ค่าเริ่มต้นของมันเอง)
  var actionDateTs = now_();
  var rawActionDate = String(p.action_date || '').trim();
  if (rawActionDate) {
    var customActionDate = new Date(rawActionDate);
    if (isNaN(customActionDate.getTime())) return { ok: false, errors: ['วันที่ดำเนินการไม่ถูกต้อง'], work: work };
    actionDateTs = customActionDate;
  }

  // 2026-10-21 ตามข้อแก้ไขผู้บริหาร — ผลการพิจารณาเป็น "แก้ไข 2 เดือน"/"แก้ไข 6 เดือน" (transition ไป s7_2/s7_3)
  // ต้องให้เจ้าหน้าที่ระบุ "วันครบกำหนดแก้ไข" เองจากปฏิทินเสมอ ห้ามคำนวณอัตโนมัติจาก 2/6 เดือน (ตามที่ผู้บริหารสั่ง
  // ชัดเจน) ตรวจจาก transition.to_state (workflow code จริง) ไม่ใช่ label/ข้อความปุ่ม — กันกระทบ transition อื่น
  var revisionDueDateObj = null;
  if (REVISION_DUE_DATE_STATE_KEYS_[transition.to_state]) {
    var rawDueDate = String(p.revision_due_date || '').trim();
    if (!rawDueDate) return { ok: false, errors: ['กรุณาระบุวันครบกำหนดแก้ไข'], work: work };
    revisionDueDateObj = new Date(rawDueDate);
    if (isNaN(revisionDueDateObj.getTime())) return { ok: false, errors: ['กรุณาระบุวันครบกำหนดแก้ไข'], work: work };
  }

  // 2026-11-19 — requirement PART B7/PART O "ห้ามปล่อย stale revision_due_date ค้างใน backend" — บั๊กจริงที่พบ:
  // เดิมเขียน Works.revision_due_date เฉพาะตอน transition ไป s7_2/s7_3 เท่านั้น (revisionDueDateObj ไม่ null
  // ด้านบน) แต่ไม่เคย "ล้าง" ค่าเดิมเลยถ้า transition รอบถัดไปไปเข้า s7_1 (ผ่าน)/s7_4 (ไม่ผ่าน) แทน (เคสนี้เกิด
  // จริงได้ตอน Admin ใช้ action 'reassigned' ย้อน current_station_key กลับไป "s7" เปล่าแล้วเลือกผลใหม่) แก้โดย
  // เคลียร์ revision_due_date ทุกครั้งที่ transition ปลายทางเป็น s7_1/s7_4 ตรงๆ (ไม่กระทบ transition อื่นเลย —
  // เงื่อนไขนี้ true เฉพาะ 2 transition นี้เท่านั้นในทั้งระบบ)
  var clearRevisionDueDate = transition.to_state === 's7_1' || transition.to_state === 's7_4';

  var rawBookNo = String(p.book_no || '').trim();

  // 2026-11-26 — requirement "แก้ BUG เลขหนังสือ Step 3" ข้อ 6: "ห้ามเปลี่ยนสถานะ...หากยังบันทึกข้อมูลที่จำเป็น
  // ไม่ครบ" ตรวจจาก stateDef (station ปัจจุบันก่อน transition, main step ของ "แถวที่กำลังกรอกอยู่" — ไม่ใช่
  // target) ผ่าน STEP_FIELD_CONFIG_ เดียวกับที่ renderStaffWorkflowRowsTable_ (Views.gs) ใช้ตัดสินว่าจะโชว์ช่อง
  // เลขหนังสือไหม (usesBookNo) จึงตรงกับ UI เป๊ะ: step 2 (mode='checkbox', target s3_1/s3_2 อยู่ group 3 ที่ใช้
  // book_no ก็จริง แต่ตัดสินจาก stateDef=s2 เองไม่ใช่ target จึงไม่ถูกบังคับ — ตรงตามที่ Step 2 ไม่ควรมีช่องนี้)
  var currentMainStepN = stateDef ? parseInt(parentStepOrder_(stateDef.station_order), 10) : 0;
  var currentStepCfg = STEP_FIELD_CONFIG_[currentMainStepN] || {};
  var currentRequiresBookNo = currentStepCfg.mode === 'date_bookno' || currentStepCfg.mode === 'date_bookno_duedate';
  if (currentRequiresBookNo && !rawBookNo) {
    return { ok: false, errors: ['กรุณาระบุเลขหนังสือ'], work: work };
  }

  var newState = stationsMap[transition.to_state];
  if (!newState) return { ok: false, errors: ['ไม่พบ state ปลายทาง (' + transition.to_state + ')'], work: work };

  var nowTs = now_();
  var newOwnerOrg = resolveResponsibleOrg_(newState, work);
  var updates = {
    current_station_key: newState.station_key, current_status_public: newState.public_status,
    handoff_pending: false, current_owner_org: newOwnerOrg,
    current_handler_name: user.display_name || user.user_email, next_step_text: newState.public_hint || '',
  };
  // 2026-12-08 — requirement "WORKFLOW UPDATE — Preserve First Evaluation & Independent Second Evaluation" ข้อ
  // 3/7/14: Root Cause จริง (ตรวจจาก WORKFLOW_TRANSITIONS_SEED, Constants.gs) — s9_4_s10_pass/s9_4_s10_fail (ผล
  // รอบที่ 2) มี result_value="ผ่าน"/"ไม่ผ่าน" เหมือน s7_s7_1/s7_s7_4 (ผลรอบแรก) เขียนลง evaluation_result คอลัมน์
  // เดียวกันมาตลอด ทำให้รอบ 2 เขียนทับผลรอบแรกจริงเมื่องานเดินผ่าน s7_2/s7_3 (แก้ไข) มาก่อน แยกปลายทางการเขียนตาม
  // from_state ของ transition เอง (s9_4 เท่านั้น = รอบ 2) ไปลงคอลัมน์ใหม่ evaluation_result_round2 แทน
  // (SHEET_HEADERS[SHEET.WORKS], Constants.gs) evaluation_result เดิมคงค่าผลรอบแรกไว้ตลอดไปนับจากนี้ ไม่ถูกแก้
  // โดย transition อื่นใดนอกจาก s7_s7_1..s7_s7_4 เหมือนเดิมทุกประการ
  if (transition.result_value) {
    if (transition.from_state === 's9_4') updates.evaluation_result_round2 = transition.result_value;
    else updates.evaluation_result = transition.result_value;
  }
  // 2026-10-21 — เขียนวันครบกำหนดแก้ไขที่เจ้าหน้าที่เลือกเองลง Works (เฉพาะ transition s7_2/s7_3 เท่านั้น ตัวแปร
  // เป็น null สำหรับ transition อื่นทั้งหมด จึงไม่กระทบ/เขียนทับค่าเดิมของ transition อื่นเลย)
  if (revisionDueDateObj) updates.revision_due_date = revisionDueDateObj;
  else if (clearRevisionDueDate) updates.revision_due_date = '';
  updateWorkRow_(ss, work.work_id, updates);

  appendRowByHeader_(ss.getSheetByName(SHEET.STATUS_HISTORY), SHEET_HEADERS[SHEET.STATUS_HISTORY], {
    history_id: Utilities.getUuid(), work_id: work.work_id, tracking_no: work.tracking_no, action: 'transition',
    from_station: work.current_station_key, to_station: newState.station_key,
    from_org: work.current_owner_org, to_org: newOwnerOrg,
    action_by: user.user_email, action_by_org: user.organization, action_date: actionDateTs,
    note: transition.button_label + (note ? ' — ' + note : ''),
    // revision_due_date: คอลัมน์นี้มีอยู่แล้วแต่เดิมเขียนค่าว่างเสมอ (ยังไม่เคยมี feature ใช้จริง) ตอนนี้บันทึกค่า
    // จริงเป็น audit trail ของการตั้งวันครบกำหนดแก้ไขแต่ละครั้ง (ข้อ 9 — ผู้แก้ไข/วันเวลา มีอยู่แล้วใน action_by/
    // action_date คอลัมน์เดิมของแถวนี้)
    revision_reasons: '', revision_due_date: revisionDueDateObj || '', attachment_url: '', created_at: nowTs,
    book_no: rawBookNo,
  });

  return { ok: true, work_id: work.work_id, to_station: newState.station_key, action: 'transition', resultLabel: transition.button_label };
}

/**
 * 2026-11-26 — requirement "ปรับ Workflow ขั้นตอนที่ 2 และ 3" PART A1/A3/A4: แก้ไขผลการตรวจสอบเอกสารของ Step 2
 * ย้อนหลัง (ครบถ้วน <-> ไม่ครบถ้วน) แยกจาก performStateTransition_ โดยตั้งใจ — ฟังก์ชันนั้นมี invariant
 * "transition.from_state ต้องตรงกับ work.current_station_key" ฝังอยู่ (computeEligibleTransitions_) ซึ่งไม่จริง
 * อีกต่อไปกรณีนี้ (ตัดสินที่ s2 ไปแล้ว current_station_key ขยับไป s3_1/s3_2 ทันที) — เขียนฟังก์ชันแยกชื่อชัดเจนแทน
 * การขยาย/ทำลาย invariant เดิมของฟังก์ชันหลัก (ไม่กระทบ Transition Rule เดิมเลยตามที่ระบุห้าม)
 *
 * Safety gate (ข้อ A4 "ต้องผ่านการตรวจสอบผลกระทบต่อ Workflow ก่อน ห้าม Reset/ทำข้อมูลขั้นตอนถัดไปสูญหาย"):
 * อนุญาตเฉพาะตอน current_station_key ยังเป็น s3_1/s3_2 ตรงๆ เท่านั้น (ยังไม่มีการบันทึกข้อมูล Step 3 เอง — ปลอดภัย
 * 100%) ถ้า Workflow เดินต่อไปไกลกว่านี้แล้ว (s4 ขึ้นไป) ปฏิเสธทันที — Views.gs เองก็ไม่แสดงปุ่มนี้ให้กดอยู่แล้วใน
 * กรณีนั้น แต่ตรวจซ้ำฝั่ง server เสมอ (ห้ามเชื่อ client) ไม่พยายาม "ย้อน Workflow ที่ไปไกลแล้ว" แบบที่ผู้ใช้เองก็
 * ระบุว่ายังไม่ต้องการให้ทำในรอบนี้ (เทียบเคียง Step 7 "ประเภท B" ที่งดไว้ก่อนหน้า)
 *
 * Append-only เสมอ (ข้อ A4 "ห้ามเขียนผลล่าสุดทับประวัติเดิม") — เขียน StatusHistory แถวใหม่ from_station='s2'
 * เพิ่มอีกแถว ไม่แก้ไข/ลบแถวเดิมเลยสักแถว ให้ buildInspectionHistoryEvents_ (Views.gs) เห็นเป็นรอบตรวจสอบใหม่
 * ตามจริง (รอบที่ 3, 4, ... ต่อไปเรื่อยๆ ถ้าแก้ซ้ำ)
 */
/**
 * 2026-12-02 (รอบ 5) — requirement "Unified Create/Edit Pattern" PART C3/G2/G3: เดิมฟังก์ชันนี้รับแค่ new_to_state/
 * note (ไม่มี action_date/book_no เลย — เขียน action_date=now()/book_no='' ตายตัวเสมอ) ตอนนี้ UI ฝั่ง Views.gs
 * (ปุ่มดินสอแถว done ของ Step 2) ส่ง action_date/book_no/history_id มาด้วยเสมอ (ต้องกรอกทั้งคู่ตาม G2) แยก 2
 * เส้นทางชัดเจนตาม G3:
 *   กรณีที่ 1 "แก้ไขข้อมูลที่บันทึกผิด" (เลือกผลเดิม, new_to_state === current_station_key, มี history_id มาด้วย)
 *     -> อัปเดต action_date/book_no ของแถว StatusHistory เดิมตรงๆ (updateSheetRowByKey_ เดิม — ไม่สร้างแถวใหม่,
 *     ไม่เปลี่ยน current_station_key/current_status_public เลย) + AuditLog ตาม Pattern เดิมของ performEditStepDate_
 *   กรณีที่ 2 "ตรวจสอบเอกสารใหม่" (เลือกผลอื่น) -> สร้าง transition + StatusHistory แถวใหม่ตามเดิมทุกประการ
 *     (ไม่เขียนทับแถวเก่า) เปลี่ยนแค่ action_date/book_no จาก now()/'' ตายตัว เป็นค่าที่เจ้าหน้าที่กรอกจริง
 */
function performReviseInspectionResult_(ss, user, e) {
  var p = (e && e.parameter) || {};
  var workId = String(p.work_id || '').trim();
  var newToState = String(p.new_to_state || '').trim();
  var note = String(p.note || '').trim();
  var historyId = String(p.history_id || '').trim();
  var rawBookNo = String(p.book_no || '').trim();

  var work = findWorkById_(ss, workId);
  if (!work) return { ok: false, errors: ['ไม่พบงานที่ระบุ'] };

  if (work.current_station_key !== 's3_1' && work.current_station_key !== 's3_2') {
    return { ok: false, errors: ['ไม่สามารถแก้ไขผลตรวจสอบเอกสารย้อนหลังได้ — ขั้นตอนถัดไปดำเนินการไปแล้ว'], work: work };
  }

  var stationsMap = getStationsMap_(ss);
  var s2Station = stationsMap['s2'];
  var isAdmin = user.role === 'Admin';
  var isResponsible = s2Station && user.organization === resolveResponsibleOrg_(s2Station, work);
  if (!isAdmin && !isResponsible) {
    return { ok: false, errors: ['ไม่มีสิทธิ์แก้ไขผลตรวจสอบเอกสาร'], work: work };
  }

  var rawActionDate = String(p.action_date || '').trim();
  if (!rawActionDate) return { ok: false, errors: ['กรุณาระบุวันที่ดำเนินการ'], work: work };
  var actionDateObj = new Date(rawActionDate);
  if (isNaN(actionDateObj.getTime())) return { ok: false, errors: ['วันที่ดำเนินการไม่ถูกต้อง'], work: work };

  var transition = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS))
    .filter(function (t) { return t.active && t.from_state === 's2' && t.to_state === newToState; })[0];
  if (!transition) return { ok: false, errors: ['ไม่พบตัวเลือกผลการตรวจสอบที่ระบุ'], work: work };

  if (transition.to_state === work.current_station_key) {
    // กรณีที่ 1 — ผลเดิม แก้ไขแค่วันที่/เลขหนังสือของแถวเดิม ไม่สร้างประวัติใหม่ (G3 "ห้ามเขียนทับประวัติครั้งแรก"
    // ตีความตรงข้าม คือห้ามสร้างซ้ำ ไม่ใช่ห้ามแก้แถวที่กำลังแก้อยู่ตรงๆ — เหมือน performEditStepDate_ เดิมทุกจุด)
    if (!historyId) return { ok: true, work_id: work.work_id, resultLabel: transition.button_label, errors: [] };
    var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
    var oldRow = readSheetAsObjects_(historySheet).filter(function (h) { return h.history_id === historyId; })[0];
    var updated = updateSheetRowByKey_(historySheet, 'history_id', historyId,
      { action_date: actionDateObj, book_no: rawBookNo });
    if (updated) {
      writeAuditLog_(user.user_email, 'edit_inspection_result', work.work_id, 'action_date/book_no (s2)',
        oldRow ? (formatDateDDMMYYYYBuddhist_(oldRow.action_date) + ' / ' + (oldRow.book_no || '')) : '',
        rawActionDate + ' / ' + rawBookNo);
    }
    return { ok: true, work_id: work.work_id, resultLabel: transition.button_label, errors: [] };
  }

  // กรณีที่ 2 — เปลี่ยนผลจริง (ครบถ้วน<->ไม่ครบถ้วน) ต้องมีหมายเหตุถ้า transition นี้ requires_note (เดิม)
  if (transition.requires_note && !note) {
    return { ok: false, errors: ['กรุณาระบุหมายเหตุ'], work: work };
  }

  var newState = stationsMap[transition.to_state];
  if (!newState) return { ok: false, errors: ['ไม่พบ state ปลายทาง (' + transition.to_state + ')'], work: work };

  var nowTs = now_();
  var newOwnerOrg = resolveResponsibleOrg_(newState, work);
  updateWorkRow_(ss, work.work_id, {
    current_station_key: newState.station_key, current_status_public: newState.public_status,
    handoff_pending: false, current_owner_org: newOwnerOrg,
    current_handler_name: user.display_name || user.user_email, next_step_text: newState.public_hint || '',
  });

  appendRowByHeader_(ss.getSheetByName(SHEET.STATUS_HISTORY), SHEET_HEADERS[SHEET.STATUS_HISTORY], {
    history_id: Utilities.getUuid(), work_id: work.work_id, tracking_no: work.tracking_no, action: 'transition',
    from_station: 's2', to_station: newState.station_key,
    from_org: work.current_owner_org, to_org: newOwnerOrg,
    action_by: user.user_email, action_by_org: user.organization, action_date: actionDateObj,
    note: transition.button_label + (note ? ' — ' + note : ''),
    revision_reasons: '', revision_due_date: '', attachment_url: '', created_at: nowTs, book_no: rawBookNo,
  });

  return { ok: true, work_id: work.work_id, resultLabel: transition.button_label, errors: [] };
}

/**
 * Diagnostic (2026-10-21, ข้อแก้ไขผู้บริหาร ข้อ 3 — ตรวจ data flow จริง ไม่เดา) — log เฉพาะ 4 ค่าที่ผู้ใช้ขอ
 * ของงาน 1 รายการ ตาม tracking_no: registration_no/current_state/result/revision_due_date รันจาก Editor
 * โดยตรง (ไม่มี _ ต่อท้ายชื่อฟังก์ชัน — ขึ้นใน dropdown "เรียกใช้ฟังก์ชัน" ได้เลย) ไม่ระบุ tracking_no จะใช้
 * ค่าเริ่มต้น "69-220" (ตัวอย่างที่ผู้ใช้อ้างถึง) — ชี้ชัดในผล log ว่าปัญหาอยู่ที่ขั้นตอน Save หรือขั้นตอน
 * render ของ Owner View กันเดา
 */
function logWorkRevisionDueDate(trackingNo) {
  trackingNo = trackingNo || '69-220';
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var work = works.filter(function (w) { return String(w.tracking_no || '').trim() === String(trackingNo).trim(); })[0];
  if (!work) { Logger.log('=== ไม่พบงาน tracking_no="' + trackingNo + '" ==='); return; }
  var stationsMap = getStationsMap_(ss);
  var station = stationsMap[work.current_station_key];
  Logger.log('registration_no = ' + work.tracking_no);
  Logger.log('current_state = ' + (station ? station.station_order : '(ไม่พบ station)') + ' (station_key: ' + work.current_station_key + ')');
  Logger.log('result (evaluation_result) = ' + JSON.stringify(work.evaluation_result));
  Logger.log('revision_due_date = ' + JSON.stringify(work.revision_due_date) + ' (typeof: ' + typeof work.revision_due_date + ')');
  if (!work.revision_due_date) {
    Logger.log('=== revision_due_date ว่าง/ไม่มีค่า — root cause อยู่ที่ขั้นตอน "Save" จริง (transition นี้เกิดขึ้นก่อนมี feature นี้ หรือตอน transition ไม่ได้กรอกวันที่) ไม่ใช่ปัญหาการแสดงผล Owner View — ใช้กล่อง "กำหนด/แก้ไขวันครบกำหนดแก้ไข (Admin)" ในหน้ารายละเอียดผลงานกำหนดย้อนหลังได้ ===');
  } else {
    Logger.log('=== revision_due_date มีค่าจริงแล้ว ถ้า Owner View ยังไม่แสดง "ภายในวันที่" root cause อยู่ที่ขั้นตอน render/Owner View แทน ไม่ใช่ Save ===');
  }
}

/**
 * Diagnostic (2026-11-09 — ตรวจบั๊กจริง "เลือก 7.1 (ผ่าน) แล้ว badge ผลการเลือก ไม่ขึ้น" ยืนยันแล้วว่า
 * current_station_key เปลี่ยนเป็น s7_1 จริง แต่ evaluation_result ว่าง และ badge ไม่ขึ้น — log ทุกค่าที่
 * resultCellHtml (renderStaffWorkflowRowsTable_, Views.gs) ใช้จริงเพื่อหา root cause ตรงจุด ไม่เดา)
 * รันจาก Editor โดยตรง ไม่มี _ ต่อท้ายชื่อ ไม่ระบุ tracking_no ใช้ "69-220" เป็นค่าเริ่มต้น
 */
function logStep7BadgeDiagnosis(trackingNo) {
  trackingNo = trackingNo || '69-220';
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var work = works.filter(function (w) { return String(w.tracking_no || '').trim() === String(trackingNo).trim(); })[0];
  if (!work) { Logger.log('=== ไม่พบงาน tracking_no="' + trackingNo + '" ==='); return; }

  Logger.log('work_id = ' + work.work_id);
  Logger.log('current_station_key = ' + work.current_station_key);
  Logger.log('evaluation_result = ' + JSON.stringify(work.evaluation_result));

  var history = readSheetAsObjects_(ss.getSheetByName(SHEET.STATUS_HISTORY))
    .filter(function (h) { return h.work_id === work.work_id; });
  Logger.log('--- StatusHistory ของงานนี้ (' + history.length + ' แถว) ---');
  history.forEach(function (h) {
    Logger.log('action=' + h.action + ' to_station=' + h.to_station + ' action_date=' + h.action_date + ' note=' + h.note);
  });

  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS));
  Logger.log('--- WorkflowTransitions ที่ from_state="s7" (ชีตจริง ไม่ใช่ seed ใน Constants.gs) ---');
  transitions.filter(function (t) { return t.from_state === 's7'; }).forEach(function (t) {
    Logger.log('transition_id=' + t.transition_id + ' to_state=' + t.to_state + ' button_label=' + JSON.stringify(t.button_label) +
      ' result_value=' + JSON.stringify(t.result_value) + ' active=' + t.active + ' (typeof active: ' + typeof t.active + ')');
  });

  var stationsSheet = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_STATES));
  Logger.log('--- WorkflowStates station_key=s7/s7_1/s7_2/s7_3/s7_4 (ชีตจริง) ---');
  stationsSheet.filter(function (s) { return ['s7', 's7_1', 's7_2', 's7_3', 's7_4'].indexOf(s.station_key) !== -1; }).forEach(function (s) {
    Logger.log('station_key=' + s.station_key + ' station_order=' + JSON.stringify(s.station_order) + ' active=' + s.active + ' (typeof: ' + typeof s.active + ')');
  });

  // จำลอง branchFromCount/rep/isDecisionHub เหมือน buildStaffWorkflowModel_ + renderStaffWorkflowRowsTable_ จริง
  var branchFromCount = {};
  transitions.forEach(function (t) { if (t.active) branchFromCount[t.from_state] = (branchFromCount[t.from_state] || 0) + 1; });
  Logger.log('branchFromCount["s7"] = ' + branchFromCount['s7']);

  var doneMap = {};
  history.forEach(function (h) {
    if (!h.to_station) return;
    if (h.action !== 'registered' && h.action !== 'transition' && h.action !== 'reassigned') return;
    doneMap[h.to_station] = { enteredAt: h.action_date };
  });
  var rep = null;
  ['s7', 's7_1', 's7_2', 's7_3', 's7_4'].forEach(function (key) {
    var d = doneMap[key];
    if (d && (!rep || new Date(d.enteredAt).getTime() >= new Date(rep.enteredAt).getTime())) rep = { enteredAt: d.enteredAt, stationKey: key };
  });
  Logger.log('rep (จำลอง) = ' + JSON.stringify(rep));
  Logger.log('=== ถ้า branchFromCount["s7"] ไม่ใช่ 4 หรือ active ของ s7_1-4 ไม่ใช่ true = root cause อยู่ที่ชีต (ข้อมูล stale/ผิด) ไม่ใช่โค้ด render ===');
}

/**
 * Diagnostic (2026-11-25 — ตรวจ regression "กด update ข้อมูลไม่ได้" ปุ่มจาง/เทาตลอด) — สมมติฐานที่ต้องยืนยัน:
 * ปุ่ม "✓ อัปเดตข้อมูล" disabled เพราะ "ไม่มี .swfg-input ที่ไม่ disabled อยู่บนหน้าเลย" ซึ่งเกิดได้ถ้างานนี้ยังค้าง
 * อยู่ที่ station แรกจริง (s1, STEP_FIELD_CONFIG_ mode 'readonly_register' = ไม่มี control ให้กดเสมอไม่ว่า state
 * จะเป็นอะไร — ดูคอมเมนต์เต็มที่ registerNewWork_, Register.gs) งานนี้ถ้าถูกลงทะเบียนก่อนแก้บั๊ก auto-advance
 * (deploy @22) จะไม่ถูกแก้ย้อนหลังให้ เพราะ auto-advance ทำงานแค่ตอนลงทะเบียนครั้งเดียวเท่านั้น ไม่ใช่โค้ดใหม่คิดขึ้น
 * เป็นการตรวจค่าจริงในชีตล้วนๆ ไม่แก้ข้อมูลใดๆ รันจาก Editor โดยตรง (ไม่มี _ ต่อท้ายชื่อ)
 */
function logStuckAtFirstStationDiagnosis(workId) {
  var ss = getSpreadsheet_();
  var work = findWorkById_(ss, workId);
  if (!work) { Logger.log('=== ไม่พบงาน work_id="' + workId + '" ==='); return; }

  var firstStation = getFirstActiveStation_(ss);
  Logger.log('work_id = ' + work.work_id + ' tracking_no = ' + work.tracking_no);
  Logger.log('current_station_key = ' + work.current_station_key);
  Logger.log('first active station (getFirstActiveStation_) = ' + firstStation.station_key);
  Logger.log('ค้างอยู่ station แรกจริงหรือไม่ = ' + (work.current_station_key === firstStation.station_key));

  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS));
  var fromFirst = transitions.filter(function (t) { return t.active && t.from_state === firstStation.station_key; });
  Logger.log('--- active transitions จาก station แรก (' + firstStation.station_key + ') ---');
  fromFirst.forEach(function (t) {
    Logger.log('transition_id=' + t.transition_id + ' to_state=' + t.to_state + ' button_label=' + JSON.stringify(t.button_label));
  });
  Logger.log('จำนวน active transition จาก station แรก = ' + fromFirst.length + ' (ต้องเป็น 1 พอดี ถึงจะ auto-advance ได้ตอนลงทะเบียนใหม่)');

  var stationsMap = getStationsMap_(ss);
  var currentStateDef = stationsMap[work.current_station_key];
  var user = { role: 'Admin', organization: '(diagnostic-admin)' };
  var eligible = computeEligibleTransitions_(ss, work, currentStateDef, user);
  Logger.log('eligibleTransitions (สมมติเป็น Admin) จาก current_station_key จริง = ' + eligible.length + ' ตัว');
  eligible.forEach(function (t) { Logger.log('  -> transition_id=' + t.transition_id + ' to_state=' + t.to_state); });

  Logger.log('=== ถ้า "ค้างอยู่ station แรก" = true -> ยืนยัน root cause: งานนี้ลงทะเบียนก่อนมี auto-advance (deploy @22) ไม่มีทางขยับสถานะจาก UI ได้เลย ต้องรัน migration แก้ย้อนหลัง ===');
}

/** wrapper ไม่ต้องใส่ parameter — กด Run จาก Editor dropdown ได้ตรง (work_id จาก regression report 25/11/2569) */
function logStuckAtFirstStationDiagnosisForReportedWork() {
  logStuckAtFirstStationDiagnosis('3a5c208a-cc08-4d89-94fb-7e70e9df3e8c');
}

/**
 * Diagnostic (2026-11-25 รอบ 2 — ผล migrateRestoreStep2DirectDecision() ออกมาว่า s2_s3_1/s2_s3_2 เป็น
 * "true -> true" (ไม่ได้เปลี่ยนจาก false) และไม่เจอ transition_id="s2_s3" เลย — ขัดกับสมมติฐานเดิมที่ว่า
 * s2_s3_1/s2_s3_2 เคยถูกปิดจาก migrateAddState3Hub() ต้องตรวจสภาพจริงทั้งหมดของ from_state="s2"/"s3" ตอนนี้
 * ก่อนสรุปอะไรต่อ ไม่เดา) รันจาก Editor โดยตรง ไม่ต้องใส่ parameter
 */
function logWorkflowTransitionsFromS2AndS3() {
  var ss = getSpreadsheet_();
  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS));
  ['s2', 's3', 's3_1', 's3_2', 's3_3'].forEach(function (fromKey) {
    Logger.log('--- transitions จาก from_state="' + fromKey + '" ---');
    var rows = transitions.filter(function (t) { return t.from_state === fromKey; });
    if (!rows.length) { Logger.log('  (ไม่มีแถวเลย)'); return; }
    rows.forEach(function (t) {
      Logger.log('  transition_id=' + t.transition_id + ' to_state=' + t.to_state + ' active=' + t.active +
        ' (typeof: ' + typeof t.active + ') button_label=' + JSON.stringify(t.button_label) + ' result_value=' + JSON.stringify(t.result_value));
    });
  });
}

/**
 * 2026-11-26 — ตรวจรายงาน "Step 2 ไม่บันทึกเลขหนังสือ" (หลัง UI Consolidation) — วันที่ขึ้นแต่เลขหนังสือว่าง
 * จำลองการคำนวณ rep/hubResolutionByFromStation ของ renderStaffWorkflowRowsTable_ (Views.gs) ทีละขั้นตอนเพื่อหา
 * ว่าหลุดจุดไหนจริง ไม่เดา — อ่านอย่างเดียว ไม่แก้ข้อมูลใดๆ รันจาก Editor โดยตรง แก้ trackingNo ด้านล่างก่อนรัน
 */
function logStep2MergedBookNoDiagnosis(trackingNo) {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var work = works.filter(function (w) { return String(w.tracking_no || '').trim() === String(trackingNo).trim(); })[0];
  if (!work) { Logger.log('=== ไม่พบงาน tracking_no="' + trackingNo + '" ==='); return; }

  Logger.log('work_id = ' + work.work_id);
  Logger.log('current_station_key = ' + work.current_station_key);

  var history = readSheetAsObjects_(ss.getSheetByName(SHEET.STATUS_HISTORY)).filter(function (h) { return h.work_id === work.work_id; });
  Logger.log('--- StatusHistory ทั้งหมดของงานนี้ (' + history.length + ' แถว) ---');
  history.forEach(function (h) {
    Logger.log('history_id=' + h.history_id + ' action=' + h.action + ' from=' + h.from_station + ' to=' + h.to_station +
      ' action_date=' + h.action_date + ' created_at=' + h.created_at + ' book_no=' + JSON.stringify(h.book_no));
  });

  var doneMap = {};
  history.forEach(function (h) {
    if (!h.to_station) return;
    if (h.action !== 'registered' && h.action !== 'transition' && h.action !== 'reassigned') return;
    doneMap[h.to_station] = { enteredAt: h.action_date, historyId: h.history_id, createdAt: h.created_at, bookNo: h.book_no };
  });
  Logger.log('--- doneMap ของ station ในกลุ่ม step 3 (s3/s3_1/s3_2/s3_3) ---');
  ['s3', 's3_1', 's3_2', 's3_3'].forEach(function (k) {
    Logger.log('  doneMap["' + k + '"] = ' + JSON.stringify(doneMap[k] || null));
  });

  var hubResolutionByFromStation = {};
  history.forEach(function (h) {
    if (h.action !== 'transition' || !h.from_station || !h.to_station) return;
    var prevEntry = hubResolutionByFromStation[h.from_station];
    if (!prevEntry || new Date(h.created_at).getTime() >= new Date(prevEntry.createdAt).getTime()) {
      hubResolutionByFromStation[h.from_station] = {
        toStation: h.to_station, enteredAt: h.action_date, historyId: h.history_id, createdAt: h.created_at, bookNo: h.book_no,
      };
    }
  });
  Logger.log('--- hubResolutionByFromStation (from_station -> ล่าสุด) ---');
  ['s2', 's3_1', 's3_2', 's3_3'].forEach(function (k) {
    Logger.log('  hubResolutionByFromStation["' + k + '"] = ' + JSON.stringify(hubResolutionByFromStation[k] || null));
  });

  var groupStationKeys = ['s3', 's3_1', 's3_2', 's3_3'];
  var rep = null;
  groupStationKeys.forEach(function (k) {
    var d = doneMap[k];
    if (d && (!rep || new Date(d.createdAt).getTime() >= new Date(rep.createdAt).getTime())) {
      rep = { enteredAt: d.enteredAt, historyId: d.historyId, stationKey: k, createdAt: d.createdAt, bookNo: d.bookNo };
    }
  });
  Logger.log('--- rep จำลอง (ก่อน fallback) = ' + JSON.stringify(rep) + ' ---');
  if (rep && !rep.bookNo) {
    var fb = hubResolutionByFromStation[rep.stationKey];
    Logger.log('--- fallback lookup hubResolutionByFromStation["' + rep.stationKey + '"] = ' + JSON.stringify(fb || null) + ' ---');
    Logger.log((fb && fb.bookNo)
      ? ('=== fallback ควรทำงาน book_no จริง = ' + fb.bookNo + ' — ถ้าหน้าจอยังไม่ขึ้น แปลว่าโค้ด render มีบั๊กจุดอื่น ===')
      : '=== fallback หาไม่เจอ/book_no ว่างจริงในชีต — ต้องตรวจ performStateTransition_/Save Payload ว่า book_no ถึง server จริงไหม ===');
  } else if (rep && rep.bookNo) {
    Logger.log('=== rep.bookNo มีค่าอยู่แล้วตั้งแต่ scan แรก ไม่ต้อง fallback: ' + rep.bookNo + ' ===');
  } else {
    Logger.log('=== ไม่พบ rep เลย (ไม่มี StatusHistory เข้ากลุ่ม step 3 เลย) ===');
  }
}

/** แก้เลขทะเบียนตรงนี้ก่อนรัน (กด Run จาก Editor dropdown ตรงฟังก์ชันนี้) */
function logStep2MergedBookNoDiagnosisRun() {
  logStep2MergedBookNoDiagnosis('69-274');
}

/**
 * 2026-11-26 — requirement "FINAL WORKFLOW — Step 6-9" ตรวจก่อนแก้ (ตามที่ระบุ "ตรวจสอบ Internal Code และ
 * Sub-state จริงของระบบก่อน Implement") — ต้องรู้ว่า s9_4 (ขั้นตอนสุดท้ายของรอบแก้ไข) มี active transition ย้อน
 * กลับไป bare s7 (เพื่อให้ตัดสินผลการพิจารณาใหม่ที่ Display Step 6 ได้จริง) อยู่แล้วหรือยัง หรือมีแค่ s9_4->s10
 * ตรงๆ (เขียน evaluation_result ตรงๆ ไม่ผ่าน hub) — ไม่เดา รันดูชีตจริงก่อน รันจาก Editor โดยตรง ไม่ต้องใส่ parameter
 */
/**
 * 2026-11-26 — requirement "ตรวจสอบ Owner Timeline Mapping" ข้อ 12: ตรวจเลขทะเบียน 69-276 แบบ read-only จริง
 * เรียกฟังก์ชันจริงที่ระบบใช้ (ownerStepLabelForStationOrder_/resolveOwnerStep_, PublicTrack.gs) ตรงๆ ไม่คำนวณ
 * ซ้ำเอง เพื่อยืนยันว่า "ขั้นตอนปัจจุบัน"/"Timeline" อ่านจากแหล่งเดียวกันจริงหรือไม่ ไม่แก้ข้อมูลใดๆ ทั้งสิ้น
 */
function logOwnerTimelineMappingCheck(trackingNo) {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var work = works.filter(function (w) { return String(w.tracking_no || '').trim() === String(trackingNo).trim(); })[0];
  if (!work) { Logger.log('=== ไม่พบงาน tracking_no="' + trackingNo + '" ==='); return; }

  var stationsMap = getStationsMap_(ss);
  var currentStation = stationsMap[work.current_station_key];
  Logger.log('work_id = ' + work.work_id);
  Logger.log('current_station_key = ' + work.current_station_key);
  Logger.log('current station_order = ' + (currentStation ? currentStation.station_order : '(ไม่พบ station)'));
  Logger.log('current station_name = ' + (currentStation ? currentStation.station_name : ''));
  Logger.log('evaluation_result = ' + JSON.stringify(work.evaluation_result));
  Logger.log('revision_due_date = ' + JSON.stringify(work.revision_due_date));
  Logger.log('current_status_public = ' + work.current_status_public);

  var ownerStep = resolveOwnerStep_(currentStation ? currentStation.station_order : '0');
  Logger.log('resolveOwnerStep_(current station_order) = ' + ownerStep);
  Logger.log('ownerStepLabelForStationOrder_(current station_order) = "' + ownerStepLabelForStationOrder_(currentStation ? currentStation.station_order : '0') + '"');

  var data = buildPublicResultData_(ss, work);
  var resolvedFirstRound = getResolvedFirstRoundStep_(data.steps);
  Logger.log('getResolvedFirstRoundStep_ (ผลรอบ 1) = ' + JSON.stringify(resolvedFirstRound));

  var ownerMilestones = buildOwnerRevisionTimeline_(data.steps, stationsMap, work);
  Logger.log('--- buildOwnerRevisionTimeline_ (8 ขั้นตอนที่ Timeline แสดงจริง) ---');
  (ownerMilestones || []).forEach(function (m) {
    Logger.log('  order=' + m.order + ' label=' + JSON.stringify(m.label) + ' state=' + m.state +
      ' skipped=' + !!m.skipped + ' outcome=' + JSON.stringify(m.outcome || null));
  });

  var history = getHistoryForWork_(ss, work.work_id);
  Logger.log('--- StatusHistory ล่าสุด 5 แถว ---');
  history.slice(-5).forEach(function (h) {
    Logger.log('  action=' + h.action + ' from=' + h.from_station + ' to=' + h.to_station + ' action_date=' + h.action_date);
  });
}

/** กด Run จาก Editor dropdown ตรงฟังก์ชันนี้ได้เลย (เลขทะเบียนที่ผู้ใช้ระบุ) */
function logOwnerTimelineMappingCheckRun() {
  logOwnerTimelineMappingCheck('69-276');
}

/**
 * 2026-11-26 — ตรวจรายงาน "ขั้นที่ 7 บันทึกวันที่/เลขหนังสือแล้วว่างเหมือนเดิม" (หลังเลือกแก้ไข 2 เดือนที่ขั้น 6)
 * dump StatusHistory ทั้งหมด + current_station_key จริง เพื่อดูว่าติดอยู่ที่ s7_2 (ยังไม่ confirm ไป s8_1) หรือ
 * ไปถึง s8_1 แล้วจริงแต่ book_no หาย อ่านอย่างเดียว ไม่แก้ข้อมูล
 */
function logStep6to9BookNoDiagnosis(trackingNo) {
  var ss = getSpreadsheet_();
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var work = works.filter(function (w) { return String(w.tracking_no || '').trim() === String(trackingNo).trim(); })[0];
  if (!work) { Logger.log('=== ไม่พบงาน tracking_no="' + trackingNo + '" ==='); return; }

  Logger.log('work_id = ' + work.work_id);
  Logger.log('current_station_key = ' + work.current_station_key);
  Logger.log('evaluation_result = ' + JSON.stringify(work.evaluation_result));
  Logger.log('revision_due_date = ' + JSON.stringify(work.revision_due_date));

  var history = readSheetAsObjects_(ss.getSheetByName(SHEET.STATUS_HISTORY)).filter(function (h) { return h.work_id === work.work_id; });
  Logger.log('--- StatusHistory ทั้งหมดของงานนี้ (' + history.length + ' แถว) ---');
  history.forEach(function (h) {
    Logger.log('history_id=' + h.history_id + ' action=' + h.action + ' from=' + h.from_station + ' to=' + h.to_station +
      ' action_date=' + h.action_date + ' created_at=' + h.created_at + ' book_no=' + JSON.stringify(h.book_no) +
      ' revision_due_date=' + JSON.stringify(h.revision_due_date) + ' note=' + JSON.stringify(h.note));
  });

  var stationsMap = getStationsMap_(ss);
  var currentStateDef = stationsMap[work.current_station_key];
  var user = { role: 'Admin', organization: '(diagnostic-admin)' };
  var eligible = computeEligibleTransitions_(ss, work, currentStateDef, user);
  Logger.log('eligibleTransitions (สมมติเป็น Admin) จาก current_station_key จริง = ' + eligible.length + ' ตัว');
  eligible.forEach(function (t) { Logger.log('  -> transition_id=' + t.transition_id + ' to_state=' + t.to_state); });
}

/** กด Run จาก Editor dropdown ตรงนี้ได้เลย (เลขทะเบียนที่ผู้ใช้ระบุ) */
function logStep6to9BookNoDiagnosisRun() {
  logStep6to9BookNoDiagnosis('69-279');
}

function logWorkflowTransitionsForStep6To9() {
  var ss = getSpreadsheet_();
  var transitions = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_TRANSITIONS));
  var keys = ['s7', 's7_1', 's7_2', 's7_3', 's7_4', 's8_1', 's8_2', 's8_3', 's8_4', 's8_5', 's8_6',
    's9_1', 's9_2', 's9_3', 's9_4', 's10'];
  keys.forEach(function (fromKey) {
    Logger.log('--- transitions จาก from_state="' + fromKey + '" ---');
    var rows = transitions.filter(function (t) { return t.from_state === fromKey; });
    if (!rows.length) { Logger.log('  (ไม่มีแถวเลย)'); return; }
    rows.forEach(function (t) {
      Logger.log('  transition_id=' + t.transition_id + ' to_state=' + t.to_state + ' active=' + t.active +
        ' button_label=' + JSON.stringify(t.button_label) + ' result_value=' + JSON.stringify(t.result_value) +
        ' requires_note=' + t.requires_note);
    });
  });
}

/**
 * 2026-10-21 ตามข้อแก้ไขผู้บริหาร ข้อ 8 — Admin กำหนด/แก้ไข "วันครบกำหนดแก้ไข" ย้อนหลังให้งานที่ผลรอบ 1 เป็น
 * "แก้ไข 2/6 เดือน" (s7_2/s7_3) อยู่แล้ว แต่ revision_due_date ยังว่าง (เช่น transition เกิดขึ้นก่อนมี feature
 * นี้) ไม่ใช่ state transition ใหม่ — ไม่แตะ current_station_key/current_status_public/evaluation_result เลย
 * แก้แค่ revision_due_date เท่านั้น ไม่อัปเดต updated_at ด้วย (ไม่ใช่เหตุการณ์ความคืบหน้าจริงของ workflow —
 * ถ้าปล่อยให้ updated_at ขยับ จะกระทบบรรทัด "วันที่ ::" บนการ์ดผลการพิจารณาของ Owner ให้เข้าใจผิดว่ามีการ
 * อัปเดตสถานะใหม่) ตรวจสิทธิ์ (Admin เท่านั้น) ทำที่ doPost (Code.gs) ก่อนเรียกฟังก์ชันนี้เสมอ — ที่นี่ตรวจซ้ำ
 * เฉพาะเงื่อนไข business (ต้องอยู่เส้นทางแก้ไขจริง + วันที่ต้อง valid) คืน { ok, work_id, work, errors }
 */
function performSetRevisionDueDate_(ss, user, e) {
  var p = (e && e.parameter) || {};
  var workId = String(p.work_id || '').trim();
  var work = findWorkById_(ss, workId);
  if (!work) return { ok: false, errors: ['ไม่พบงานที่ระบุ'], work: null };

  var resolved = getResolvedFirstRoundStep_(buildPublicResultData_(ss, work).steps);
  if (!resolved || !REVISION_DUE_DATE_STATE_KEYS_[resolved.key]) {
    return { ok: false, errors: ['งานนี้ไม่ได้อยู่ในเส้นทาง "แก้ไข 2/6 เดือน" — ไม่สามารถกำหนดวันครบกำหนดแก้ไขได้'], work: work, work_id: work.work_id };
  }

  var rawDueDate = String(p.revision_due_date || '').trim();
  var dueDateObj = rawDueDate ? new Date(rawDueDate) : null;
  if (!rawDueDate || isNaN(dueDateObj.getTime())) {
    return { ok: false, errors: ['กรุณาระบุวันครบกำหนดแก้ไข'], work: work, work_id: work.work_id };
  }

  var oldDueText = formatDateDDMMYYYYBuddhist_(work.revision_due_date) || '(ยังไม่เคยกำหนด)';
  updateWorkRow_(ss, work.work_id, { revision_due_date: dueDateObj, updated_at: work.updated_at });
  writeAuditLog_(user.user_email, 'revision_due_date_edit', work.work_id, 'revision_due_date', oldDueText, formatDateDDMMYYYYBuddhist_(dueDateObj));

  return { ok: true, work_id: work.work_id, work: work, errors: [] };
}

/**
 * 2026-11-03 — หน้า Staff "Workflow เดียว" ใหม่ (renderStaffWorkflowTable_, Views.gs) ข้อ 19 ของ requirement:
 * แก้ไข "วันที่ดำเนินการ" ของขั้นตอนที่เสร็จแล้วย้อนหลัง — แก้แค่ StatusHistory.action_date ของแถวนั้นแถวเดียว
 * (reuse updateSheetRowByKey_ เดิม, Utils.gs) ไม่แตะ Works เลยแม้แต่คอลัมน์เดียว (ไม่ใช่ state transition —
 * current_station_key/current_status_public/evaluation_result/revision_due_date เดิมทั้งหมดไม่ถูกแตะ) ทุกครั้ง
 * ที่แก้ต้องลง AuditLog เก่า/ใหม่/ผู้แก้/เวลา (ข้อ 19 — writeAuditLog_ เดิมมี user_email/timestamp ให้อยู่แล้ว)
 * สิทธิ์: Admin แก้ได้ทุกแถว, เจ้าหน้าที่ทั่วไปแก้ได้เฉพาะ station ที่หน่วยงานตนเองเป็นผู้รับผิดชอบจริง
 * (resolveResponsibleOrg_ เดิม — scoping เดียวกับ computeEligibleTransitions_ ทั้งระบบ ไม่สร้างสิทธิ์ใหม่)
 * คืน { ok, work_id, errors }
 */
function performEditStepDate_(ss, user, e) {
  var p = (e && e.parameter) || {};
  var workId = String(p.work_id || '').trim();
  var historyId = String(p.history_id || '').trim();
  var work = findWorkById_(ss, workId);
  if (!work) return { ok: false, errors: ['ไม่พบงานที่ระบุ'] };

  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var historyRow = readSheetAsObjects_(historySheet).filter(function (h) {
    return h.history_id === historyId && h.work_id === workId;
  })[0];
  if (!historyRow) return { ok: false, errors: ['ไม่พบประวัติขั้นตอนที่ระบุ'] };

  var stationsMap = getStationsMap_(ss);
  var stationDef = stationsMap[historyRow.to_station];
  var isAdmin = user.role === 'Admin';
  var isResponsible = stationDef && user.organization === resolveResponsibleOrg_(stationDef, work);
  if (!isAdmin && !isResponsible) {
    return { ok: false, errors: ['ไม่มีสิทธิ์แก้ไขวันที่ของขั้นตอนนี้'] };
  }

  // 2026-11-19 — requirement "มาตรฐานตารางขั้นตอน" ข้อ Audit: รองรับแก้ "เลขหนังสือ" ย้อนหลังด้วยนอกจากวันที่
  // (book_no คอลัมน์ใหม่, Constants.gs) — ส่ง action_date มาว่างได้ถ้าแก้แค่เลขหนังสือ (ไม่บังคับกรอกวันที่ซ้ำ
  // ถ้าของเดิมถูกอยู่แล้ว) อย่างน้อยต้องมีการแก้ 1 ใน 2 ฟิลด์จริง ไม่งั้นถือเป็น error เดิม (กันเรียกเปล่าๆ)
  var hasBookNoParam = Object.prototype.hasOwnProperty.call(p, 'book_no');
  var rawNewDate = String(p.action_date || '').trim();
  var newDateObj = rawNewDate ? new Date(rawNewDate) : null;
  if (!rawNewDate && !hasBookNoParam) {
    return { ok: false, errors: ['กรุณาระบุวันที่ดำเนินการ'] };
  }
  if (rawNewDate && isNaN(newDateObj && newDateObj.getTime())) {
    return { ok: false, errors: ['กรุณาระบุวันที่ดำเนินการ'] };
  }

  var updates = {};
  if (rawNewDate) {
    var oldDateText = formatDateDDMMYYYYBuddhist_(historyRow.action_date) || '(ยังไม่เคยกำหนด)';
    if (formatDateYYYYMMDD_(historyRow.action_date) !== formatDateYYYYMMDD_(newDateObj)) {
      updates.action_date = newDateObj;
      writeAuditLog_(user.user_email, 'step_date_edit', work.work_id,
        'action_date (' + historyRow.to_station + ')', oldDateText, formatDateDDMMYYYYBuddhist_(newDateObj));
    }
  }
  if (hasBookNoParam) {
    var rawNewBookNo = String(p.book_no || '').trim();
    var oldBookNo = String(historyRow.book_no || '').trim();
    if (rawNewBookNo !== oldBookNo) {
      updates.book_no = rawNewBookNo;
      writeAuditLog_(user.user_email, 'step_book_no_edit', work.work_id,
        'book_no (' + historyRow.to_station + ')', oldBookNo || '(ยังไม่เคยกำหนด)', rawNewBookNo || '(ว่าง)');
    }
  }
  if (Object.keys(updates).length) updateSheetRowByKey_(historySheet, 'history_id', historyId, updates);

  return { ok: true, work_id: work.work_id, errors: [] };
}

/**
 * 2026-11-04 (รอบล่าสุด — ตารางกริดแนวนอนเดียว, renderStaffWorkflowGrid_, Views.gs) "✓ อัปเดตข้อมูล" ปุ่มเดียว
 * บันทึก "วันที่ดำเนินการ" ของหลายขั้นตอนหลักพร้อมกันเป็น batch — ไม่สร้าง logic validate/permission/audit ใหม่
 * ซ้ำเลย วนเรียกฟังก์ชันเดิม 2 ตัวตามประเภทของแต่ละ field ที่ส่งมา:
 *
 *   1) action_date_<history_id> (ขั้นที่ "เสร็จแล้ว" อยู่แล้ว — แก้ไขวันที่ย้อนหลัง) -> performEditStepDate_ เดิม
 *      ทีละแถว (field ไม่เปลี่ยนจากรอบก่อนหน้า)
 *   2) transition_date + transition_id (ขั้นตอน "ปัจจุบัน" ที่มีทางเดียวไม่แตกสาย — กรอกวันที่ = บันทึกว่าขั้นนี้
 *      เสร็จแล้ว ย้ายไปขั้นถัดไปจริง) -> performStateTransition_ เดิม ตรวจ eligibility/permission ซ้ำในนั้นเสมอ
 *      (ห้ามเชื่อ transition_id จาก client เปล่าๆ — ถ้าไม่ตรง eligible จริงจะ error กลับมาเฉยๆ ไม่มีทางเปลี่ยน
 *      state ผิดได้) — ไม่มีทางได้ field คู่นี้มาจาก "ขั้นตอนแตกสาย" เลย (UI ฝั่ง renderStaffWorkflowGrid_ ไม่สร้าง
 *      input นี้ให้ขั้นที่ eligibleTransitions.length>1 ตั้งแต่ต้น — ป้องกัน "เดา" ผลการพิจารณาจากวันที่เพียงอย่างเดียว)
 *
 * แถวไหนไม่ได้แก้ค่า (ว่าง หรือค่าตรงกับที่มีอยู่แล้ว) ข้ามไปเฉยๆ ไม่เขียน AuditLog/StatusHistory ซ้ำโดยไม่จำเป็น
 * (ข้อ 19 — "ห้ามเปลี่ยน state เพียงเพราะมีวันที่โดยอัตโนมัติ ถ้า rule เดิมไม่ได้กำหนดไว้" — ตีความว่าต้องเป็นการ
 * เปลี่ยนแปลงค่าจริงที่ผู้ใช้ตั้งใจแก้เท่านั้น ไม่ auto-fire จากค่าที่ไม่ได้ถูกแตะเลย)
 * คืน { ok, work_id, updatedCount, errors } — แถวที่สำเร็จแล้วยังคงถูกบันทึกจริง (ไม่ rollback ทั้ง batch เพราะ
 * 1 แถวพลาด — append-only เหมือนเดิมทั้งระบบ ไม่มีแนวคิด transaction รวม)
 */
function performSaveAllStepDates_(ss, user, e) {
  var p = (e && e.parameter) || {};
  var workId = String(p.work_id || '').trim();
  var work = findWorkById_(ss, workId);
  if (!work) return { ok: false, errors: ['ไม่พบงานที่ระบุ'], updatedCount: 0 };

  var historySheet = ss.getSheetByName(SHEET.STATUS_HISTORY);
  var historyById = {};
  readSheetAsObjects_(historySheet).forEach(function (h) {
    if (h.work_id === workId) historyById[h.history_id] = h;
  });

  var errors = [];
  var updatedCount = 0;
  Object.keys(p).forEach(function (key) {
    var m = key.match(/^action_date_(.+)$/);
    if (!m) return;
    var historyId = m[1];
    var historyRow = historyById[historyId];
    if (!historyRow) return; // ไม่ใช่ประวัติของงานนี้จริง — ข้ามเงียบๆ (field แปลกปลอม ไม่ใช่ error ของผู้ใช้)
    var rawDate = String(p[key] || '').trim();
    // 2026-11-19 — เพิ่มรองรับ book_no_<history_id> คู่กัน (คอลัมน์ "เลขหนังสือ" ใหม่ของแถว "เสร็จแล้ว") แก้ได้
    // อิสระจากวันที่ (แก้แค่อย่างใดอย่างหนึ่งก็ได้ — performEditStepDate_ เดิมรองรับแล้ว)
    var bookNoKey = 'book_no_' + historyId;
    var hasBookNoField = Object.prototype.hasOwnProperty.call(p, bookNoKey);
    var rawBookNo = hasBookNoField ? String(p[bookNoKey] || '').trim() : null;
    var dateChanged = rawDate && rawDate !== formatDateYYYYMMDD_(historyRow.action_date);
    var bookNoChanged = hasBookNoField && rawBookNo !== String(historyRow.book_no || '').trim();
    if (!dateChanged && !bookNoChanged) return; // ค่าไม่เปลี่ยนเลยทั้งคู่ — ข้าม กันเขียน AuditLog เปล่า

    var editParam = { work_id: workId, history_id: historyId };
    if (dateChanged) editParam.action_date = rawDate;
    if (hasBookNoField) editParam.book_no = rawBookNo;
    var singleResult = performEditStepDate_(ss, user, { parameter: editParam });
    if (singleResult.ok) updatedCount++;
    else errors = errors.concat(singleResult.errors.map(function (msg) { return (historyRow.to_station || historyId) + ': ' + msg; }));
  });

  // 2026-11-26 — requirement "Step 7 แก้ไขข้อมูลเหมือน Step 3" ข้อ 7/9: revision_due_date_<history_id> (พาเนล
  // แก้ไขของ Step 7 เท่านั้น — REVISION_DUE_DATE_STATE_KEYS_ gate ไว้ที่ Views.gs แล้ว) เขียนลง Works.revision_due_date
  // โดยตรงผ่าน performSetRevisionDueDate_ เดิม (ตัวเดียวกับกล่อง "กำหนด/แก้ไขวันครบกำหนดแก้ไข (Admin)" ใน
  // renderWorkDetailBody_ ใช้อยู่แล้ว — ไม่สร้าง Save Handler ใหม่) ไม่แก้ current_state/ไม่สร้าง transition ใหม่
  // ตรงตามข้อ 7 "ประเภท A แก้ไขรายละเอียด" ข้ามถ้าค่าไม่เปลี่ยน (กันเขียน AuditLog เปล่า เหมือน action_date/book_no)
  Object.keys(p).forEach(function (key) {
    var md = key.match(/^revision_due_date_(.+)$/);
    if (!md) return;
    var historyIdD = md[1];
    if (!historyById[historyIdD]) return; // ไม่ใช่ประวัติของงานนี้จริง — ข้ามเงียบๆ
    var rawDue = String(p[key] || '').trim();
    if (!rawDue) return; // ไม่บังคับแก้ — ไม่พิมพ์อะไรมาก็ไม่แตะ (กันเคลียร์ค่าโดยไม่ตั้งใจ)
    if (rawDue === formatDateYYYYMMDD_(work.revision_due_date)) return; // ไม่เปลี่ยน
    var dueResult = performSetRevisionDueDate_(ss, user, { parameter: { work_id: workId, revision_due_date: rawDue } });
    if (dueResult.ok) updatedCount++;
    else errors = errors.concat(dueResult.errors.map(function (msg) { return 'วันครบกำหนดแก้ไข: ' + msg; }));
  });

  // ขั้นตอนปัจจุบัน (ทางเดียว ไม่แตกสาย, รวม Step 4-6 ที่ใช้ Checkbox ตั้งค่า transition_date เองฝั่ง client เป็น
  // วันนี้ตอนติ๊ก — ดู STAFF_CHECKBOX_SCRIPT_, Views.gs ไม่ใช่ field คนละชนิดกัน ใช้กลไกเดิมทั้งหมด) กรอกวันที่ =
  // เสร็จสิ้นขั้นนี้จริง เรียก performStateTransition_ เดิม — เพิ่มส่ง book_no ผ่านถ้ามี (step 3/7/8/9/10)
  var rawTransitionDate = String(p.transition_date || '').trim();
  var transitionId = String(p.transition_id || '').trim();
  if (rawTransitionDate && transitionId) {
    var transParam = { work_id: workId, transition_id: transitionId, action_date: rawTransitionDate, note: '' };
    if (Object.prototype.hasOwnProperty.call(p, 'book_no')) transParam.book_no = String(p.book_no || '').trim();
    var transResult = performStateTransition_(ss, user, { parameter: transParam });
    if (transResult.ok) updatedCount++;
    else errors = errors.concat(transResult.errors.map(function (msg) { return 'ขั้นตอนปัจจุบัน: ' + msg; }));
  }

  return { ok: errors.length === 0, work_id: workId, updatedCount: updatedCount, errors: errors };
}

/**
 * ประมวลผล action ที่ส่งมาจากฟอร์ม (e.parameter) — ตรวจสิทธิ์ซ้ำ, validate ฟิลด์เฉพาะ action,
 * อัปเดตแถว Works + บันทึก StatusHistory เสมอ (append-only)
 * คืน { ok:true, work_id, action } หรือ { ok:false, errors:[...] }
 */
function performWorkAction_(ss, user, e) {
  var p = (e && e.parameter) || {};
  var workId = p.work_id;
  var action = p.action;

  var work = findWorkById_(ss, workId);
  if (!work) return { ok: false, errors: ['ไม่พบงานที่ระบุ'] };

  var stationsMap = getStationsMap_(ss);
  var station = stationsMap[work.current_station_key];
  var eligible = computeEligibleActions_(work, station, user);
  if (eligible.indexOf(action) === -1) {
    return { ok: false, errors: ['ไม่สามารถทำรายการนี้ได้ — สิทธิ์ไม่ตรงหรือสถานะของงานเปลี่ยนไปแล้ว กรุณาสแกนใหม่'] };
  }

  var nowTs = now_();
  var updates = {};
  var hist = {
    history_id: Utilities.getUuid(), work_id: work.work_id, tracking_no: work.tracking_no, action: action,
    from_station: work.current_station_key, to_station: work.current_station_key,
    from_org: work.current_owner_org, to_org: work.current_owner_org,
    action_by: user.user_email, action_by_org: user.organization, action_date: nowTs,
    note: '', revision_reasons: '', revision_due_date: '', attachment_url: '', created_at: nowTs,
  };

  switch (action) {
    case 'more_info':
      var infoNote = String(p.note || '').trim();
      if (!infoNote) return { ok: false, errors: ['กรุณาระบุรายละเอียดที่ขอเพิ่มเติม'] };
      hist.note = infoNote;
      break;

    case 'terminated':
      var termNote = String(p.note || '').trim();
      if (!termNote) return { ok: false, errors: ['กรุณาระบุเหตุผลที่ยุติกระบวนการ'] };
      updates = { current_status_public: 'terminated', next_step_text: '' };
      hist.note = termNote;
      break;

    case 'closed':
      var closeNote = String(p.note || '').trim();
      if (!closeNote) return { ok: false, errors: ['Admin ต้องระบุเหตุผลก่อนปิดงาน'] };
      updates = { current_status_public: 'done', handoff_pending: false, next_step_text: '' };
      hist.note = closeNote;
      writeAuditLog_(user.user_email, 'closed', work.work_id, 'current_status_public', work.current_status_public, 'done');
      break;

    case 'reassigned':
      var targetOrg = String(p.target_org || '').trim();
      var targetStationKey = String(p.target_station || '').trim();
      var reassignNote = String(p.note || '').trim();
      if (!targetOrg) return { ok: false, errors: ['กรุณาเลือกหน่วยงานที่รับผิดชอบใหม่'] };
      if (!reassignNote) return { ok: false, errors: ['Admin ต้องระบุเหตุผลก่อนเปลี่ยนผู้รับผิดชอบ'] };

      if (targetStationKey) {
        // ย้ายสถานีด้วย (ไม่ใช่แค่เปลี่ยนหน่วยงานเจ้าของ) — ใช้ตอนต้องดันงานย้อนกลับเข้าสถานีก่อนหน้า
        // เช่น ส่งกลับเข้ารอบพิจารณาใหม่หลังเจ้าของผลงานแก้ไขเสร็จ ซึ่ง action forwarded ทำไม่ได้ (next_station_key ไปทางเดียว)
        var targetStation = stationsMap[targetStationKey];
        if (!targetStation) return { ok: false, errors: ['ไม่พบสถานีที่เลือก'] };
        updates = { current_station_key: targetStation.station_key, current_owner_org: targetStation.org,
          current_status_public: targetStation.public_status, handoff_pending: false, next_step_text: targetStation.public_hint || '' };
        hist.to_station = targetStation.station_key;
        hist.to_org = targetStation.org;
        hist.note = reassignNote;
        writeAuditLog_(user.user_email, 'reassigned', work.work_id, 'current_station_key', work.current_station_key, targetStation.station_key);
      } else {
        updates = { current_owner_org: targetOrg };
        hist.to_org = targetOrg;
        hist.note = reassignNote;
        writeAuditLog_(user.user_email, 'reassigned', work.work_id, 'current_owner_org', work.current_owner_org, targetOrg);
      }
      break;

    default:
      return { ok: false, errors: ['ไม่รู้จัก action นี้'] };
  }

  updateWorkRow_(ss, work.work_id, updates);
  appendRowByHeader_(ss.getSheetByName(SHEET.STATUS_HISTORY), SHEET_HEADERS[SHEET.STATUS_HISTORY], hist);

  return { ok: true, work_id: work.work_id, action: action };
}

/** เส้นทางหน้า "สแกน QR" ทั้งหมด (ไม่มี token / มี token / เลือก action แล้ว) — ใช้ทั้ง auto-route จาก ?t= และ ?page=scan */
function renderScanRoute_(ss, user, params, baseUrl) {
  var token = String(params.t || '').trim().toUpperCase();
  if (!token) {
    return renderStaffPage_('สแกน QR', renderScanEntryBody_(baseUrl, ''), user, 'scan', baseUrl);
  }

  var work = findWorkByQrToken_(ss, token);
  if (!work) {
    return renderStaffPage_('สแกน QR', renderScanEntryBody_(baseUrl, 'ไม่พบเอกสารที่ตรงกับรหัส "' + token + '"'), user, 'scan', baseUrl);
  }

  var stationsMap = getStationsMap_(ss);
  var station = stationsMap[work.current_station_key];
  var eligible = computeEligibleActions_(work, station, user);
  var eligibleTransitions = computeEligibleTransitions_(ss, work, station, user);

  var doAction = String(params.do || '').trim();
  var transId = String(params.trans || '').trim();

  if (transId) {
    var transitionMatch = null;
    for (var i = 0; i < eligibleTransitions.length; i++) {
      if (eligibleTransitions[i].transition_id === transId) { transitionMatch = eligibleTransitions[i]; break; }
    }
    if (!transitionMatch) {
      // 2026-10-08 ตามที่ผู้ใช้ขอ — หน้า "รายละเอียดผลงาน" (renderScanWorkBody_) เปลี่ยน title header จาก
      // "สแกน QR" เป็น "รายละเอียดข้อมูล" เฉพาะหน้านี้ (route/function name/QR logic เดิมทั้งหมด ไม่แตะ) หน้า
      // สแกนเข้า token จริง (renderScanEntryBody_ ด้านบน) ยังเป็น "สแกน QR" เหมือนเดิม
      return renderStaffPage_('รายละเอียดข้อมูล', renderScanWorkBody_(ss, work, eligible, eligibleTransitions, baseUrl, token,
        ['ไม่สามารถทำรายการนี้ได้ในสถานะปัจจุบัน']), user, 'scan', baseUrl);
    }
    return renderStaffPage_('สแกน QR', renderTransitionFormBody_(work, transitionMatch, baseUrl, token, [], {}), user, 'scan', baseUrl);
  }

  if (doAction) {
    if (eligible.indexOf(doAction) === -1) {
      return renderStaffPage_('รายละเอียดข้อมูล', renderScanWorkBody_(ss, work, eligible, eligibleTransitions, baseUrl, token,
        ['ไม่สามารถทำรายการนี้ได้ในสถานะปัจจุบัน']), user, 'scan', baseUrl);
    }
    return renderStaffPage_('สแกน QR', renderActionFormBody_(ss, work, station, doAction, baseUrl, token, [], {}), user, 'scan', baseUrl);
  }

  return renderStaffPage_('รายละเอียดข้อมูล', renderScanWorkBody_(ss, work, eligible, eligibleTransitions, baseUrl, token, []), user, 'scan', baseUrl);
}

/** งานที่หน่วยงานนี้ทำ transition ต่อได้ ณ ขณะนี้ — ใช้กับเมนู "ส่งต่อ" (ไม่ต้องสแกน QR ก่อน) */
function getForwardableWorks_(ss, org) {
  var stationsMap = getStationsMap_(ss);
  var works = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKS));
  var fakeUser = { role: 'ผู้รับผิดชอบ', organization: org };
  return works.filter(function (w) {
    if (TERMINAL_STATUSES_.indexOf(w.current_status_public) !== -1) return false;
    var station = stationsMap[w.current_station_key];
    return computeEligibleTransitions_(ss, w, station, fakeUser).length > 0;
  }).sort(byUpdatedAtDesc_);
}

/** รายชื่อบทบาท (receive_role/approve_role) ทั้งหมดที่ใช้อยู่จริงในชีต WorkflowStates (ไม่ซ้ำ) — ใช้เป็นตัวเลือก dropdown ในฟอร์มแก้ไขสถานี ของ Admin */
function getDistinctStationRoles_(ss) {
  var stations = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_STATES));
  var seen = { '-': true };
  var out = ['-'];
  stations.forEach(function (s) {
    [s.receive_role, s.approve_role].forEach(function (r) {
      r = String(r || '').trim();
      if (r && !seen[r]) { seen[r] = true; out.push(r); }
    });
  });
  return out;
}

/** รายชื่อหน่วยงานทั้งหมดที่ปรากฏใน WorkflowStates (ไม่ซ้ำ, ไม่รวม sentinel ORG_FROM) — ใช้เป็นตัวเลือกในฟอร์ม "เปลี่ยนผู้รับผิดชอบ" ของ Admin */
function getDistinctStationOrgs_(ss) {
  var stations = readSheetAsObjects_(ss.getSheetByName(SHEET.WORKFLOW_STATES));
  var seen = {};
  var out = [];
  stations.forEach(function (s) {
    if (s.org && s.org !== 'ORG_FROM' && !seen[s.org]) { seen[s.org] = true; out.push(s.org); }
  });
  return out;
}
