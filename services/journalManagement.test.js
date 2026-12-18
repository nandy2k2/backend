const {test}=require('node:test'),assert=require('node:assert/strict'),{expected}=require('./journalManagement');
test('frequency anchors expected months and excludes future and out-of-subscription issues',()=>{
 assert.deepEqual(expected({start:'2026-02',frequency:3},'2026','2026-12'),['2026-02','2026-05','2026-08','2026-11']);
 assert.deepEqual(expected({start:'2025-11',end:'2026-05',frequency:6},'2026','2026-12'),['2026-05']);
 assert.deepEqual(expected({start:'2026-01',frequency:1},'2026','2026-03'),['2026-01','2026-02','2026-03']);
});
