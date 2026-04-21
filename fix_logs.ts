import fs from 'fs';

const file = 'audit_logs.json';
const data = JSON.parse(fs.readFileSync(file, 'utf8'));

const uuidMap = new Map();
let legacyIdCounter = 900;

const updated = data.map(l => {
  let uId = l.userId;
  if (uId && uId.length > 10 && !uId.startsWith('P')) {
    if (!uuidMap.has(uId)) {
      uuidMap.set(uId, `P${legacyIdCounter.toString()}`);
      legacyIdCounter++;
    }
    uId = uuidMap.get(uId);
  }
  return { ...l, userId: uId };
});

fs.writeFileSync(file, JSON.stringify(updated, null, 2));
console.log('Fixed historical UUIDs');
