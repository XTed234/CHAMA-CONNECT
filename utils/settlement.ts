export type SettlementDirection = 'group_owes_member' | 'member_owes_group' | 'settled';

export interface SettlementInput {
  totalContributed: number;
  payoutsReceived: number;
  outstandingFine: number;
}

export interface Settlement extends SettlementInput {
  net: number; // signed: positive means the group pays the member
  amount: number; // always positive: how much changes hands
  direction: SettlementDirection;
}

// Bad data (negative, missing, NaN) counts as zero rather than breaking the maths.
function clean(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function computeSettlement(input: SettlementInput): Settlement {
  const totalContributed = clean(input.totalContributed);
  const payoutsReceived = clean(input.payoutsReceived);
  const outstandingFine = clean(input.outstandingFine);

  const net = totalContributed - payoutsReceived - outstandingFine;
  const direction: SettlementDirection =
    net > 0 ? 'group_owes_member' : net < 0 ? 'member_owes_group' : 'settled';

  return { totalContributed, payoutsReceived, outstandingFine, net, amount: Math.abs(net), direction };
}

function kes(n: number): string {
  return 'KES ' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Plain-English sentence for an alert or a screen.
export function describeSettlement(
  s: Settlement,
  opts: { viewer?: 'member' | 'chairperson'; name?: string } = {}
): string {
  const breakdown = `Paid in ${kes(s.totalContributed)}, received ${kes(s.payoutsReceived)}, unpaid fines ${kes(s.outstandingFine)}.`;
  const who = opts.name ?? 'The member';

  if (opts.viewer === 'chairperson') {
    if (s.direction === 'group_owes_member') return `${who}: the group pays ${kes(s.amount)}. ${breakdown}`;
    if (s.direction === 'member_owes_group') return `${who} owes the group ${kes(s.amount)}. ${breakdown}`;
    return `${who}: nothing is owed either way. ${breakdown}`;
  }

  if (s.direction === 'group_owes_member') return `If you leave now, the group pays you ${kes(s.amount)}. ${breakdown}`;
  if (s.direction === 'member_owes_group') return `If you leave now, you owe the group ${kes(s.amount)}. ${breakdown}`;
  return `If you leave now, nothing is owed either way. ${breakdown}`;
}