import { emptyState, todayIn } from '../public/state.mjs';

export function testState(now = new Date()) {
  const clinic = { name:'Example Clinic', address:'Test address', lat:56.9533, lon:24.1046, timezone:'Europe/Riga' };
  const notes = [
    {id:'d1',date:'2026-12-20',category:'Cold',text:'The first sample note.',question:'What should I write down?',discuss:true},
    {id:'d2',date:'2026-12-22',category:'Travel',text:'The second sample note.',question:'Where should I wait?',discuss:true},
    {id:'d3',date:'2026-12-24',category:'Cold',text:'The third sample note.',question:'',discuss:true},
  ];
  return {...emptyState(),profile:{name:'Alex',clinic},visits:[{id:'demo-visit',date:todayIn(clinic.timezone,now),time:'14:30',status:'planned',completedDate:null}],notes};
}
