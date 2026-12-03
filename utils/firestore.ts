import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  getDoc,
  query,
  where,
  orderBy,
  Timestamp,
  runTransaction,
  increment,
} from 'firebase/firestore';
import { db } from '@/config/firebase';
import { DEMO_MODE } from '@/config/appConfig';
import { computeSettlement, Settlement } from '@/utils/settlement';
import { shouldFine } from '@/utils/fines';
import { Chama, Membership, Cycle, Contribution, Fine, Payout } from '@/types';

// ─── Helpers ────────────────────────────────────────────────────────────────

function fisherYates<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function formatKES(amount: number): string {
  return `KES ${Number(amount).toLocaleString('en-KE')}`;
}

export function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const hours = diff / (1000 * 60 * 60);
  if (hours < 1) return 'Just now';
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  if (hours < 48) return 'Yesterday';
  if (hours < 168) return `${Math.floor(hours / 24)}d ago`;
  return date.toLocaleDateString('en-KE', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ─── Chama ───────────────────────────────────────────────────────────────────

export async function createChama(
  chairpersonId: string,
  data: {
    name: string;
    description: string;
    contributionAmount: number;
    contributionDayOfMonth: number;
    fineAmount: number;
    chairpersonName: string;
    chairpersonEmail: string;
  }
): Promise<string> {
  console.log('[Firestore] createChama:', data.name, 'by', chairpersonId);
  const chamaRef = await addDoc(collection(db, 'chamas'), {
    name: data.name,
    description: data.description,
    chairpersonId,
    contributionAmount: data.contributionAmount,
    contributionDayOfMonth: data.contributionDayOfMonth,
    fineAmount: data.fineAmount,
    currency: 'KES',
    createdAt: new Date().toISOString(),
    currentCycleId: null,
    memberCount: 1,
  });

  await addDoc(collection(db, 'memberships'), {
    userId: chairpersonId,
    chamaId: chamaRef.id,
    status: 'active',
    joinedAt: new Date().toISOString(),
    totalContributed: 0,
    outstandingFine: 0,
    userName: data.chairpersonName,
    userEmail: data.chairpersonEmail,
  });

  // Update user role to chairperson
  await setDoc(doc(db, 'users', chairpersonId), { role: 'chairperson' }, { merge: true });

  console.log('[Firestore] createChama success, id:', chamaRef.id);
  return chamaRef.id;
}

export async function requestJoinChama(
  userId: string,
  chamaId: string,
  userName: string,
  userEmail: string
): Promise<void> {
  console.log('[Firestore] requestJoinChama:', userId, '->', chamaId);
  // Check if already a member
  const q = query(
    collection(db, 'memberships'),
    where('userId', '==', userId),
    where('chamaId', '==', chamaId)
  );
  const existing = await getDocs(q);
  if (!existing.empty) {
    throw new Error('You already have a membership request for this chama.');
  }
  await addDoc(collection(db, 'memberships'), {
    userId,
    chamaId,
    status: 'pending',
    joinedAt: new Date().toISOString(),
    totalContributed: 0,
    outstandingFine: 0,
    userName,
    userEmail,
  });
  console.log('[Firestore] requestJoinChama success');
}

export async function approveMember(membershipId: string): Promise<void> {
  console.log('[Firestore] approveMember:', membershipId);
  const memberRef = doc(db, 'memberships', membershipId);
  const memberSnap = await getDoc(memberRef);
  if (!memberSnap.exists()) throw new Error('Membership not found');
  const memberData = memberSnap.data() as Membership;

  await updateDoc(memberRef, { status: 'active' });
  await updateDoc(doc(db, 'chamas', memberData.chamaId), {
    memberCount: increment(1),
  });
  console.log('[Firestore] approveMember success');
}

export async function rejectMember(membershipId: string): Promise<void> {
  console.log('[Firestore] rejectMember:', membershipId);
  await deleteDoc(doc(db, 'memberships', membershipId));
  console.log('[Firestore] rejectMember success');
}

// ─── Contributions ───────────────────────────────────────────────────────────

export async function recordContribution(
  userId: string,
  chamaId: string,
  cycleId: string,
  amount: number,
  userName: string
): Promise<void> {
  console.log('[Firestore] recordContribution:', userName, amount, 'KES');

  // Check existing contribution for this cycle
  const q = query(
    collection(db, 'contributions'),
    where('userId', '==', userId),
    where('cycleId', '==', cycleId)
  );
  const existing = await getDocs(q);

  const chamaDoc = await getDoc(doc(db, 'chamas', chamaId));
  const chamaData = chamaDoc.data() as Chama;
  const required = chamaData.contributionAmount;

  let totalPaid = amount;
  let existingContribId: string | null = null;

  if (!existing.empty) {
    const existingContrib = existing.docs[0];
    existingContribId = existingContrib.id;
    totalPaid = (existingContrib.data().amount || 0) + amount;
  }

  const status = totalPaid >= required ? 'paid' : 'partial';

  if (existingContribId) {
    await updateDoc(doc(db, 'contributions', existingContribId), {
      amount: totalPaid,
      status,
      date: new Date().toISOString(),
    });
  } else {
    await addDoc(collection(db, 'contributions'), {
      userId,
      chamaId,
      cycleId,
      amount,
      date: new Date().toISOString(),
      status,
      userName,
    });
  }

  // Update membership total
  const memberQ = query(
    collection(db, 'memberships'),
    where('userId', '==', userId),
    where('chamaId', '==', chamaId)
  );
  const memberSnap = await getDocs(memberQ);
  if (!memberSnap.empty) {
    await updateDoc(doc(db, 'memberships', memberSnap.docs[0].id), {
      totalContributed: increment(amount),
    });
  }

  // Update cycle total
  await updateDoc(doc(db, 'cycles', cycleId), {
    totalContributions: increment(amount),
  });

  console.log('[Firestore] recordContribution success, status:', status);
}

// ─── Cycles ──────────────────────────────────────────────────────────────────

export async function startNewCycle(chamaId: string, memberIds: string[]): Promise<string> {
  console.log('[Firestore] startNewCycle for chama:', chamaId, 'members:', memberIds.length);

  // Get current cycle number
  const cyclesQ = query(
    collection(db, 'cycles'),
    where('chamaId', '==', chamaId),
    orderBy('cycleNumber', 'desc')
  );
  const cyclesSnap = await getDocs(cyclesQ);
  const lastCycleNumber = cyclesSnap.empty ? 0 : (cyclesSnap.docs[0].data().cycleNumber || 0);

  const shuffled = fisherYates(memberIds);
  const chamaDoc = await getDoc(doc(db, 'chamas', chamaId));
  const chamaData = chamaDoc.data() as Chama;
  const payoutAmount = chamaData.contributionAmount * memberIds.length;

  const cycleRef = await addDoc(collection(db, 'cycles'), {
    chamaId,
    cycleNumber: lastCycleNumber + 1,
    startDate: new Date().toISOString(),
    status: 'active',
    payoutQueue: shuffled,
    completedPayouts: [],
    totalContributions: 0,
    payoutAmount,
  });

  await updateDoc(doc(db, 'chamas', chamaId), {
    currentCycleId: cycleRef.id,
  });

  console.log('[Firestore] startNewCycle success, cycleId:', cycleRef.id);
  return cycleRef.id;
}

// ─── Payouts ─────────────────────────────────────────────────────────────────

export async function simulatePayout(
  cycleId: string,
  chamaId: string,
  userId: string,
  amount: number,
  userName: string,
  cycleNumber: number
): Promise<void> {
  console.log('[Firestore] simulatePayout:', userName, amount, 'KES, cycle:', cycleNumber);

  await runTransaction(db, async (transaction) => {
    const cycleRef = doc(db, 'cycles', cycleId);
    const cycleSnap = await transaction.get(cycleRef);
    if (!cycleSnap.exists()) throw new Error('Cycle not found');

    const cycleData = cycleSnap.data() as Cycle;
    const nextIndex = cycleData.completedPayouts.length;
    const expectedUserId = cycleData.payoutQueue[nextIndex];

    if (expectedUserId !== userId) {
      throw new Error('This member is not next in the payout queue.');
    }

    const newCompleted = [...cycleData.completedPayouts, userId];
    const isLastPayout = newCompleted.length === cycleData.payoutQueue.length;

    transaction.update(cycleRef, {
      completedPayouts: newCompleted,
      ...(isLastPayout ? { status: 'completed', endDate: new Date().toISOString() } : {}),
    });

    // Create payout record
    const payoutRef = doc(collection(db, 'payouts'));
    transaction.set(payoutRef, {
      userId,
      chamaId,
      cycleId,
      amount,
      date: new Date().toISOString(),
      cycleNumber,
      userName,
    });

    console.log('[Firestore] simulatePayout transaction complete, isLast:', isLastPayout);
  });

  // If cycle completed, start new one
  const cycleSnap = await getDoc(doc(db, 'cycles', cycleId));
  if (cycleSnap.exists() && cycleSnap.data().status === 'completed') {
    console.log('[Firestore] Cycle completed, fetching active members for new cycle');
    const membersQ = query(
      collection(db, 'memberships'),
      where('chamaId', '==', chamaId),
      where('status', '==', 'active')
    );
    const membersSnap = await getDocs(membersQ);
    const memberIds = membersSnap.docs.map((d) => d.data().userId as string);
    if (memberIds.length > 0) {
      await startNewCycle(chamaId, memberIds);
    }
  }
}

// ─── Fines ───────────────────────────────────────────────────────────────────

export async function applyFine(
  userId: string,
  chamaId: string,
  cycleId: string,
  amount: number,
  reason: string,
  userName: string
): Promise<void> {
  console.log('[Firestore] applyFine:', userName, amount, 'KES, reason:', reason);
  await addDoc(collection(db, 'fines'), {
    userId,
    chamaId,
    cycleId,
    amount,
    reason,
    appliedAt: new Date().toISOString(),
    status: 'outstanding',
    userName,
  });

  const memberQ = query(
    collection(db, 'memberships'),
    where('userId', '==', userId),
    where('chamaId', '==', chamaId)
  );
  const memberSnap = await getDocs(memberQ);
  if (!memberSnap.empty) {
    await updateDoc(doc(db, 'memberships', memberSnap.docs[0].id), {
      outstandingFine: increment(amount),
    });
  }
  console.log('[Firestore] applyFine success');
}

export async function markFinePaid(fineId: string, userId: string, chamaId: string, amount: number): Promise<void> {
  console.log('[Firestore] markFinePaid:', fineId);
  await updateDoc(doc(db, 'fines', fineId), { status: 'paid' });

  const memberQ = query(
    collection(db, 'memberships'),
    where('userId', '==', userId),
    where('chamaId', '==', chamaId)
  );
  const memberSnap = await getDocs(memberQ);
  if (!memberSnap.empty) {
    const current = memberSnap.docs[0].data().outstandingFine || 0;
    await updateDoc(doc(db, 'memberships', memberSnap.docs[0].id), {
      outstandingFine: Math.max(0, current - amount),
    });
  }
  console.log('[Firestore] markFinePaid success');
}

export interface FineCheckResult {
  checked: number; // members who owed a contribution this cycle
  fined: number; // members fined by this run
  skippedReason?: string;
}

// Fines every member who is short once the due date has passed. Safe to run as often as you like:
// a member is never fined twice for the same cycle. `asOf` lets the demo pretend time has passed.
export async function checkAndApplyFines(chamaId: string, asOf: Date = new Date()): Promise<FineCheckResult> {
  console.log('[Firestore] checkAndApplyFines for chama:', chamaId, 'as of', asOf.toISOString());
  const chamaDoc = await getDoc(doc(db, 'chamas', chamaId));
  if (!chamaDoc.exists()) return { checked: 0, fined: 0, skippedReason: 'Chama not found.' };
  const chamaData = chamaDoc.data() as Chama;
  if (!chamaData.currentCycleId) return { checked: 0, fined: 0, skippedReason: 'There is no active cycle yet.' };

  const cycleDoc = await getDoc(doc(db, 'cycles', chamaData.currentCycleId));
  if (!cycleDoc.exists()) return { checked: 0, fined: 0, skippedReason: 'Active cycle not found.' };
  const cycleData = cycleDoc.data() as Cycle;
  const cycleStart = new Date(cycleData.startDate);

  const membersQ = query(
    collection(db, 'memberships'),
    where('chamaId', '==', chamaId),
    where('status', '==', 'active')
  );
  const membersSnap = await getDocs(membersQ);

  let checked = 0;
  let fined = 0;
  for (const memberDoc of membersSnap.docs) {
    const memberData = memberDoc.data() as Membership;

    // Only members who are part of this cycle owe a contribution for it.
    // Someone approved mid-cycle is not in the queue yet, so they are not fined for it.
    if (!cycleData.payoutQueue.includes(memberData.userId)) continue;
    checked += 1;

    const contribSnap = await getDocs(
      query(
        collection(db, 'contributions'),
        where('userId', '==', memberData.userId),
        where('cycleId', '==', chamaData.currentCycleId)
      )
    );
    const amountPaid = contribSnap.docs.reduce((sum, d) => sum + (Number(d.data().amount) || 0), 0);

    const fineSnap = await getDocs(
      query(
        collection(db, 'fines'),
        where('userId', '==', memberData.userId),
        where('cycleId', '==', chamaData.currentCycleId)
      )
    );

    const due = shouldFine({
      now: asOf,
      cycleStart,
      dueDay: chamaData.contributionDayOfMonth,
      amountPaid,
      amountRequired: chamaData.contributionAmount,
      alreadyFined: !fineSnap.empty,
    });

    if (due) {
      await applyFine(
        memberData.userId,
        chamaId,
        chamaData.currentCycleId,
        chamaData.fineAmount,
        'Late contribution',
        memberData.userName
      );
      fined += 1;
    }
  }
  console.log('[Firestore] checkAndApplyFines complete:', { checked, fined });
  return { checked, fined };
}

// ─── Membership lifecycle ─────────────────────────────────────────────────────

export async function requestExit(membershipId: string): Promise<void> {
  console.log('[Firestore] requestExit:', membershipId);
  await updateDoc(doc(db, 'memberships', membershipId), {
    status: 'exit_requested',
    exitRequestedAt: new Date().toISOString(),
  });
  console.log('[Firestore] requestExit success');
}

// What would this member be owed (or owe) if they left now?
export async function getSettlementPreview(
  member: Pick<Membership, 'userId' | 'chamaId' | 'totalContributed' | 'outstandingFine'>
): Promise<Settlement> {
  const payouts = await getChamaPayouts(member.chamaId);
  const payoutsReceived = payouts
    .filter((p) => p.userId === member.userId)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  return computeSettlement({
    totalContributed: member.totalContributed || 0,
    payoutsReceived,
    outstandingFine: member.outstandingFine || 0,
  });
}

// Confirms an exit: works out the settlement, takes the member out of the current payout queue
// (so the rotation is never stuck waiting for someone who has left), then saves everything.
export async function processExit(membershipId: string): Promise<Settlement> {
  console.log('[Firestore] processExit:', membershipId);
  const memberRef = doc(db, 'memberships', membershipId);
  const memberSnap = await getDoc(memberRef);
  if (!memberSnap.exists()) throw new Error('Membership not found');
  const memberData = memberSnap.data() as Membership;

  // 1. Settlement, from the stored records.
  const settlement = await getSettlementPreview(memberData);

  // 2. Remove them from the active cycle if they are still waiting for a payout.
  const chamaRef = doc(db, 'chamas', memberData.chamaId);
  const chamaSnap = await getDoc(chamaRef);
  const chamaData = chamaSnap.exists() ? (chamaSnap.data() as Chama) : null;
  let cycleFinished = false;

  if (chamaData?.currentCycleId) {
    const cycleRef = doc(db, 'cycles', chamaData.currentCycleId);
    const cycleSnap = await getDoc(cycleRef);
    if (cycleSnap.exists()) {
      const cycle = cycleSnap.data() as Cycle;
      const alreadyPaid = cycle.completedPayouts.includes(memberData.userId);
      const stillQueued = cycle.payoutQueue.includes(memberData.userId);
      if (cycle.status === 'active' && stillQueued && !alreadyPaid) {
        const newQueue = cycle.payoutQueue.filter((id) => id !== memberData.userId);
        // If everyone left in the queue has already been paid, this cycle is now complete.
        cycleFinished = newQueue.length === cycle.completedPayouts.length;
        await updateDoc(cycleRef, {
          payoutQueue: newQueue,
          payoutAmount: chamaData.contributionAmount * newQueue.length,
          ...(cycleFinished ? { status: 'completed', endDate: new Date().toISOString() } : {}),
        });
      }
    }
  }

  // 3. Mark them as exited and keep the settlement on their record.
  await updateDoc(memberRef, {
    status: 'exited',
    exitedAt: new Date().toISOString(),
    settlementAmount: settlement.net,
    settlementDirection: settlement.direction,
  });
  await updateDoc(chamaRef, { memberCount: increment(-1) });

  // 4. If their exit finished the cycle, start the next one with whoever is still active.
  if (cycleFinished) {
    const activeSnap = await getDocs(
      query(collection(db, 'memberships'), where('chamaId', '==', memberData.chamaId), where('status', '==', 'active'))
    );
    const remaining = activeSnap.docs.map((d) => d.data().userId as string);
    if (remaining.length > 0) await startNewCycle(memberData.chamaId, remaining);
  }

  console.log('[Firestore] processExit success:', settlement.direction, settlement.amount);
  return settlement;
}

// ─── Demo Fallback Data for UI Preview ───────────────────────────────────────

const MOCK_CYCLE: Cycle = {
  id: 'cycle_demo_1',
  chamaId: 'chama_demo_1',
  cycleNumber: 3,
  startDate: '2025-03-01T00:00:00.000Z',
  status: 'active',
  payoutQueue: [
    'demo_user_chairperson',
    'demo_mem_2',
    'demo_mem_3',
    'demo_mem_4',
    'demo_mem_5',
    'demo_mem_6',
  ],
  completedPayouts: ['demo_mem_2'],
  totalContributions: 20000,
  payoutAmount: 30000,
};

const MOCK_MEMBERS: Membership[] = [
  {
    id: 'mem_demo_1',
    userId: 'demo_user_chairperson',
    chamaId: 'chama_demo_1',
    status: 'active',
    joinedAt: '2025-01-01T00:00:00.000Z',
    totalContributed: 30000,
    outstandingFine: 0,
    userName: 'Faith Wanjiku',
    userEmail: 'faith.wanjiku@connectchama.ke',
  },
  {
    id: 'mem_demo_2',
    userId: 'demo_mem_2',
    chamaId: 'chama_demo_1',
    status: 'active',
    joinedAt: '2025-01-02T00:00:00.000Z',
    totalContributed: 30000,
    outstandingFine: 0,
    userName: 'Grace Muthoni',
    userEmail: 'grace.m@example.com',
  },
  {
    id: 'mem_demo_3',
    userId: 'demo_mem_3',
    chamaId: 'chama_demo_1',
    status: 'active',
    joinedAt: '2025-01-05T00:00:00.000Z',
    totalContributed: 25000,
    outstandingFine: 200,
    userName: 'Mercy Achieng',
    userEmail: 'mercy.a@example.com',
  },
  {
    id: 'mem_demo_4',
    userId: 'demo_mem_4',
    chamaId: 'chama_demo_1',
    status: 'active',
    joinedAt: '2025-01-10T00:00:00.000Z',
    totalContributed: 30000,
    outstandingFine: 0,
    userName: 'David Kiprono',
    userEmail: 'david.k@example.com',
  },
  {
    id: 'mem_demo_5',
    userId: 'demo_mem_5',
    chamaId: 'chama_demo_1',
    status: 'pending',
    joinedAt: '2025-03-02T00:00:00.000Z',
    totalContributed: 0,
    outstandingFine: 0,
    userName: 'Brian Otieno',
    userEmail: 'brian.o@example.com',
  },
  {
    id: 'mem_demo_6',
    userId: 'demo_mem_6',
    chamaId: 'chama_demo_1',
    status: 'active',
    joinedAt: '2025-01-15T00:00:00.000Z',
    totalContributed: 20000,
    outstandingFine: 0,
    userName: 'Esther Njeri',
    userEmail: 'esther.n@example.com',
  },
];

const MOCK_CONTRIBUTIONS: Contribution[] = [
  {
    id: 'contrib_demo_1',
    userId: 'demo_user_chairperson',
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 5000,
    date: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
    status: 'paid',
    userName: 'Faith Wanjiku',
  },
  {
    id: 'contrib_demo_2',
    userId: 'demo_mem_2',
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 5000,
    date: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
    status: 'paid',
    userName: 'Grace Muthoni',
  },
  {
    id: 'contrib_demo_3',
    userId: 'demo_mem_3',
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 3000,
    date: new Date(Date.now() - 72 * 3600 * 1000).toISOString(),
    status: 'partial',
    userName: 'Mercy Achieng',
  },
  {
    id: 'contrib_demo_4',
    userId: 'demo_mem_4',
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 5000,
    date: new Date(Date.now() - 96 * 3600 * 1000).toISOString(),
    status: 'paid',
    userName: 'David Kiprono',
  },
];

const MOCK_FINES: Fine[] = [
  {
    id: 'fine_demo_1',
    userId: 'demo_mem_3',
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 200,
    reason: 'Late contribution for Cycle 2',
    appliedAt: new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString(),
    status: 'outstanding',
    userName: 'Mercy Achieng',
  },
];

const MOCK_PAYOUTS: Payout[] = [
  {
    id: 'payout_demo_1',
    userId: 'demo_mem_2',
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 30000,
    date: new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString(),
    cycleNumber: 2,
    userName: 'Grace Muthoni',
  },
];

// ─── Queries ──────────────────────────────────────────────────────────────────
// In real mode these return exactly what Firestore holds, including nothing.
// Mock data is only used when DEMO_MODE is on AND the chama is the demo chama.

const isDemo = (chamaId: string) => DEMO_MODE && chamaId.startsWith('chama_demo');

function toList<T>(snap: { docs: { id: string; data: () => unknown }[] }): T[] {
  return snap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as unknown as T
  );
}

function demoContributionFor(userId: string): Contribution {
  return {
    id: `contrib_${userId}`,
    userId,
    chamaId: 'chama_demo_1',
    cycleId: 'cycle_demo_1',
    amount: 5000,
    date: new Date().toISOString(),
    status: 'paid',
    userName: 'You',
  };
}

export async function getChamaMembers(chamaId: string): Promise<Membership[]> {
  if (isDemo(chamaId)) return MOCK_MEMBERS;
  try {
    const snap = await getDocs(query(collection(db, 'memberships'), where('chamaId', '==', chamaId)));
    return toList<Membership>(snap);
  } catch (err) {
    console.error('[Firestore] getChamaMembers failed:', err);
    return [];
  }
}

export async function getActiveCycle(chamaId: string): Promise<Cycle | null> {
  if (isDemo(chamaId)) return MOCK_CYCLE;
  try {
    const chamaDoc = await getDoc(doc(db, 'chamas', chamaId));
    const currentCycleId = chamaDoc.exists() ? (chamaDoc.data() as Chama).currentCycleId : undefined;
    if (!currentCycleId) return null;
    const cycleDoc = await getDoc(doc(db, 'cycles', currentCycleId));
    return cycleDoc.exists() ? ({ id: cycleDoc.id, ...cycleDoc.data() } as Cycle) : null;
  } catch (err) {
    console.error('[Firestore] getActiveCycle failed:', err);
    return null;
  }
}

export async function getUserContributions(userId: string, chamaId: string): Promise<Contribution[]> {
  if (isDemo(chamaId)) {
    const existing = MOCK_CONTRIBUTIONS.filter((c) => c.userId === userId);
    return existing.length > 0 ? existing : [demoContributionFor(userId)];
  }
  try {
    const q = query(
      collection(db, 'contributions'),
      where('userId', '==', userId),
      where('chamaId', '==', chamaId),
      orderBy('date', 'desc')
    );
    return toList<Contribution>(await getDocs(q));
  } catch (err) {
    console.error('[Firestore] getUserContributions failed:', err);
    return [];
  }
}

export async function getChamaContributions(chamaId: string, cycleId?: string): Promise<Contribution[]> {
  if (isDemo(chamaId)) return MOCK_CONTRIBUTIONS;
  try {
    const q = cycleId
      ? query(
          collection(db, 'contributions'),
          where('chamaId', '==', chamaId),
          where('cycleId', '==', cycleId),
          orderBy('date', 'desc')
        )
      : query(collection(db, 'contributions'), where('chamaId', '==', chamaId), orderBy('date', 'desc'));
    return toList<Contribution>(await getDocs(q));
  } catch (err) {
    console.error('[Firestore] getChamaContributions failed:', err);
    return [];
  }
}

export async function getUserFines(userId: string, chamaId: string): Promise<Fine[]> {
  if (isDemo(chamaId)) return MOCK_FINES.filter((f) => f.userId === userId);
  try {
    const q = query(
      collection(db, 'fines'),
      where('userId', '==', userId),
      where('chamaId', '==', chamaId),
      orderBy('appliedAt', 'desc')
    );
    return toList<Fine>(await getDocs(q));
  } catch (err) {
    console.error('[Firestore] getUserFines failed:', err);
    return [];
  }
}

export async function getChamaFines(chamaId: string): Promise<Fine[]> {
  if (isDemo(chamaId)) return MOCK_FINES;
  try {
    const q = query(collection(db, 'fines'), where('chamaId', '==', chamaId), orderBy('appliedAt', 'desc'));
    return toList<Fine>(await getDocs(q));
  } catch (err) {
    console.error('[Firestore] getChamaFines failed:', err);
    return [];
  }
}

export async function getChamaPayouts(chamaId: string): Promise<Payout[]> {
  if (isDemo(chamaId)) return MOCK_PAYOUTS;
  try {
    const q = query(collection(db, 'payouts'), where('chamaId', '==', chamaId), orderBy('date', 'desc'));
    return toList<Payout>(await getDocs(q));
  } catch (err) {
    console.error('[Firestore] getChamaPayouts failed:', err);
    return [];
  }
}

export async function getAllChamas(): Promise<Chama[]> {
  console.log('[Firestore] getAllChamas');
  const snap = await getDocs(collection(db, 'chamas'));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as Chama));
}
