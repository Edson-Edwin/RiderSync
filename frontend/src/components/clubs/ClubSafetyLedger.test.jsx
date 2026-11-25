import {describe, expect, it} from 'vitest';
import {reviewerChoices} from './ClubIncidents';
import {toPaise} from './ClubLedger';

describe('private club workflows',()=>{
  const mem=(user_id,role,status='ACCEPTED')=>({user_id,role,status});
  it('offers a safe officer or an explicitly chosen alternate',()=>{
    const roster=[mem('owner','OWNER'),mem('officer','ORGANIZER'),mem('me','MEMBER'),mem('peer','MEMBER'),mem('former','ORGANIZER','REMOVED')];
    expect(reviewerChoices(roster,'me','owner').map(x=>x.user_id)).toEqual(['officer']);
    expect(reviewerChoices(roster.filter(x=>x.user_id!=='officer'),'me','owner').map(x=>x.user_id)).toEqual(['peer']);
    expect(reviewerChoices(roster.filter(x=>['me','owner'].includes(x.user_id)),'me','owner')).toEqual([]);
  });
  it('parses INR to exact paise without silently rounding a fraction',()=>{
    expect(toPaise('13.01')).toBe(1301);
    expect(toPaise('0.10')).toBe(10);
    expect(toPaise('100000000.00')).toBe(10000000000);
    for(const invalid of ['0','-1','0.001','13e2','100000000.01']) expect(toPaise(invalid)).toBeNull();
  });
});
