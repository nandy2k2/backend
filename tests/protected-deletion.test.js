const test = require('node:test'), assert = require('node:assert/strict');
const { protectedDeletion, protectedDeletionPath } = require('../middleware/protectedDeletion');
const paths = ['/api/v2/studentledgermaster/delete', '/api/v2/studentledgermaster/bulk-delete', '/deletestudentledger', '/deleteallledgerentry', '/api/v2/deleteledgerstudbyfac', '/api/v2/ds1deleteuser', '/api/v2/ds1bulkdeleteuser', '/mbusers-delete', '/mbusers-bulk-delete', '/api/v2/user-data-delete', '/api/v2/student-data-upload-format-1/delete', '/api/v2/manage-all-users/menu/delete', '/api/v2/hr-biometric-attendance/delete', '/api/v2/hrattendance/delete', '/api/v2/hrattendance/matrix/delete', '/api/v2/neplms/timetable/delete', '/api/v2/neplms/otp-attendance-configuration/delete', '/api/v2/deleteexamtimetablebyfac', '/api/v2/deleteclassnewbyfac'];
test('legacy, current and bulk deletes require password; missing or wrong password never reaches controllers', () => {
  for (const url of paths) for (const password of [undefined, 'wrong', 'Pablo1803']) {
    let reached = false, status = 200, response;
    protectedDeletion({ originalUrl: url, method: 'POST', get: () => password }, { status(code) { status = code; return this; }, json(value) { response = value; } }, () => { reached = true; });
    assert.equal(reached, password === 'Pablo1803', url);
    if (!reached) { assert.equal(status, password ? 403 : 428); assert.equal(response.code, 'DELETE_PASSWORD_REQUIRED'); }
  }
});
test('read, create, save, filter removal and unrelated module deletes are unaffected', () => {
  for (const path of ['/api/v2/hrattendance', '/api/v2/neplms/timetable/save', '/api/v2/user-data-options', '/api/v2/studentledgermaster/list', '/api/v2/crm2/leads/delete', '/api/v1/deletealllibrarybyuser', '/api/v2/purchase2/delete']) assert.equal(protectedDeletionPath(path), false, path);
  assert.equal(protectedDeletionPath('/api/v2/neplms/timetable/delete', 'OPTIONS'), false);
});
