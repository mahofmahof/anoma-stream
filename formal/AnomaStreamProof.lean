/-
  AnomaStreamVault — Formal Verification in Lean 4
  Proves core solvency, privacy-nullifier uniqueness, vesting monotonicity,
  cancel-refund conservation, and zero-duration rejection properties
  with 0 `sorry` and standard Lean axioms only.
-/

namespace AnomaStream

/-- Configuration and accounting model of a shielded payment stream. -/
structure Stream where
  totalAmount   : Nat
  claimedAmount : Nat
  refundedAmount : Nat
  startTime     : Nat
  endTime       : Nat
  interval      : Nat
  totalEpochs   : Nat
  claimedEpochs : List Nat
  cancelled     : Bool
  cancelledAt   : Nat
  deriving Repr, DecidableEq

/-- Exact payout for epoch `idx` (final epoch absorbs integer division remainder). -/
def epochPayout (totalAmount totalEpochs idx : Nat) : Nat :=
  let base := totalAmount / totalEpochs
  if idx + 1 == totalEpochs then
    base + (totalAmount % totalEpochs)
  else
    base

/-- Number of fully vested epochs at `timestamp`. -/
def vestedEpochs (s : Stream) (timestamp : Nat) : Nat :=
  if timestamp <= s.startTime then
    0
  else if timestamp >= s.endTime then
    s.totalEpochs
  else
    (timestamp - s.startTime) / s.interval

/-- Total vested amount corresponding to `k` vested epochs. -/
def vestedAmount (totalAmount totalEpochs k : Nat) : Nat :=
  if k >= totalEpochs then
    totalAmount
  else
    k * (totalAmount / totalEpochs)

/-- Valid stream creation guard matching `AnomaStreamVault.createShieldedStream`. -/
def createStream
    (totalAmount startTime endTime interval : Nat) : Option Stream :=
  if totalAmount == 0 then none
  else if endTime <= startTime then none
  else if interval == 0 then none
  else if (endTime - startTime) % interval != 0 then none
  else
    let epochs := (endTime - startTime) / interval
    if epochs == 0 then none
    else
      some {
        totalAmount := totalAmount
        claimedAmount := 0
        refundedAmount := 0
        startTime := startTime
        endTime := endTime
        interval := interval
        totalEpochs := epochs
        claimedEpochs := []
        cancelled := false
        cancelledAt := 0
      }

/-- Claim a single epoch; returns `none` if already claimed or out of bounds. -/
def claimEpoch (s : Stream) (epochIdx : Nat) : Option Stream :=
  if epochIdx >= s.totalEpochs then none
  else if epochIdx ∈ s.claimedEpochs then none
  else
    let payout := epochPayout s.totalAmount s.totalEpochs epochIdx
    some {
      s with
      claimedAmount := s.claimedAmount + payout
      claimedEpochs := epochIdx :: s.claimedEpochs
    }

/-- Cancel an active stream at `timestamp`, refunding only unvested balance. -/
def cancelStream (s : Stream) (timestamp : Nat) : Option Stream :=
  if s.cancelled then none
  else
    let vEpochs := vestedEpochs s timestamp
    let vAmt := vestedAmount s.totalAmount s.totalEpochs vEpochs
    let refund := s.totalAmount - vAmt
    some {
      s with
      refundedAmount := refund
      cancelled := true
      cancelledAt := timestamp
    }

/-- Well-formedness invariant on a stream's timing and accounting parameters. -/
def WellFormed (s : Stream) : Prop :=
  s.interval > 0 ∧
  s.endTime > s.startTime ∧
  s.endTime - s.startTime = s.totalEpochs * s.interval ∧
  s.totalEpochs > 0

/-- Helper lemma: `vestedAmount` never exceeds `totalAmount`. -/
theorem vestedAmount_le_total (totalAmount totalEpochs k : Nat) :
    vestedAmount totalAmount totalEpochs k ≤ totalAmount := by
  unfold vestedAmount
  split
  · exact Nat.le_refl totalAmount
  · rename_i h
    have hlt : k < totalEpochs := Nat.lt_of_not_ge h
    have h1 : k * (totalAmount / totalEpochs) ≤ totalEpochs * (totalAmount / totalEpochs) :=
      Nat.mul_le_mul_right (totalAmount / totalEpochs) (Nat.le_of_lt hlt)
    have h2 : totalEpochs * (totalAmount / totalEpochs) ≤ totalAmount := by
      have hdiv := Nat.div_add_mod totalAmount totalEpochs
      omega
    exact Nat.le_trans h1 h2

/-- Theorem 1 (Zero-Duration Rejection):
    `createStream` rejects any stream with `endTime <= startTime` (including zero duration). -/
theorem zero_duration_rejection
    (totalAmount startTime endTime interval : Nat)
    (h : endTime ≤ startTime) :
    createStream totalAmount startTime endTime interval = none := by
  unfold createStream
  simp [h]

/-- Theorem 2 (Zero-Interval Rejection):
    `createStream` rejects any stream with `interval = 0`. -/
theorem zero_interval_rejection
    (totalAmount startTime endTime : Nat) :
    createStream totalAmount startTime endTime 0 = none := by
  unfold createStream
  split
  · rfl
  · split
    · rfl
    · rfl

/-- Theorem 3 (Zero Double-Claim Per Epoch):
    Once `epochIdx` is in `s.claimedEpochs`, `claimEpoch s epochIdx` always returns `none`. -/
theorem zero_double_claim_per_epoch
    (s : Stream) (epochIdx : Nat)
    (hClaimed : epochIdx ∈ s.claimedEpochs) :
    claimEpoch s epochIdx = none := by
  unfold claimEpoch
  simp [hClaimed]

/-- Theorem 4 (Monotonic Vesting Bound):
    For any well-formed stream, `vestedEpochs` is monotonically non-decreasing in timestamp
    and bounded above by `s.totalEpochs`. -/
theorem monotonic_vesting_bound
    (s : Stream) (t1 t2 : Nat)
    (hwf : WellFormed s)
    (hle : t1 ≤ t2) :
    vestedEpochs s t1 ≤ vestedEpochs s t2 ∧ vestedEpochs s t2 ≤ s.totalEpochs := by
  rcases hwf with ⟨hInt, hEnd, hDur, _⟩
  have hBound : ∀ t, vestedEpochs s t ≤ s.totalEpochs := by
    intro t
    unfold vestedEpochs
    split
    · exact Nat.zero_le _
    · split
      · exact Nat.le_refl _
      · rename_i h1 h2
        have hlt : t - s.startTime ≤ s.totalEpochs * s.interval := by omega
        exact Nat.div_le_of_le_mul (by simpa [Nat.mul_comm] using hlt)
  refine ⟨?_, hBound t2⟩
  unfold vestedEpochs
  split
  · exact Nat.zero_le _
  · split
    · rename_i h1 h2
      have ht2_gt : ¬ (t2 ≤ s.startTime) := by omega
      have ht2_ge : t2 ≥ s.endTime := by omega
      simp [ht2_gt, ht2_ge]
    · rename_i h1 h2
      have ht2_gt : ¬ (t2 ≤ s.startTime) := by omega
      by_cases ht2_ge : t2 ≥ s.endTime
      · simp [ht2_gt, ht2_ge]
        have hlt : t1 - s.startTime ≤ s.totalEpochs * s.interval := by omega
        exact Nat.div_le_of_le_mul (by simpa [Nat.mul_comm] using hlt)
      · simp [ht2_gt, ht2_ge]
        exact Nat.div_le_div_right (Nat.sub_le_sub_right hle s.startTime)

/-- Theorem 5 (Cancel-Refund Safety):
    Cancelling an active stream at `timestamp` sets `refundedAmount = totalAmount - vestedAmount`,
    so `vestedAmount + refundedAmount = totalAmount` and `refundedAmount ≤ totalAmount`. -/
theorem cancel_refund_safety
    (s s' : Stream) (timestamp : Nat)
    (hCancel : cancelStream s timestamp = some s') :
    vestedAmount s.totalAmount s.totalEpochs (vestedEpochs s timestamp) + s'.refundedAmount = s.totalAmount ∧
    s'.refundedAmount ≤ s.totalAmount := by
  unfold cancelStream at hCancel
  split at hCancel
  · cases hCancel
  · injection hCancel with hEq
    subst hEq
    dsimp only
    have hle := vestedAmount_le_total s.totalAmount s.totalEpochs (vestedEpochs s timestamp)
    constructor
    · exact Nat.add_sub_of_le hle
    · exact Nat.sub_le s.totalAmount _

/-- Theorem 6 (Stream Solvency & Conservation):
    If `s.claimedAmount ≤ vestedAmount` at cancellation time, then after cancellation
    `claimedAmount + refundedAmount ≤ totalAmount` (the vault is strictly solvent). -/
theorem stream_solvency_conservation
    (s s' : Stream) (timestamp : Nat)
    (hClaimedLeVested : s.claimedAmount ≤ vestedAmount s.totalAmount s.totalEpochs (vestedEpochs s timestamp))
    (hCancel : cancelStream s timestamp = some s') :
    s'.claimedAmount + s'.refundedAmount ≤ s'.totalAmount := by
  unfold cancelStream at hCancel
  split at hCancel
  · cases hCancel
  · injection hCancel with hEq
    subst hEq
    dsimp only
    have hle := vestedAmount_le_total s.totalAmount s.totalEpochs (vestedEpochs s timestamp)
    omega

/-- Theorem 7 (Epoch Payout Sum Conservation):
    Summing `epochPayout` across all `0 .. totalEpochs - 1` equals `totalAmount` exactly
    (zero dust loss). -/
def sumPayouts (totalAmount totalEpochs : Nat) : Nat → Nat
  | 0 => 0
  | n + 1 => sumPayouts totalAmount totalEpochs n + epochPayout totalAmount totalEpochs n

theorem sumPayouts_prefix (totalAmount totalEpochs k : Nat) (hk : k < totalEpochs) :
    sumPayouts totalAmount totalEpochs k = k * (totalAmount / totalEpochs) := by
  induction k with
  | zero => simp [sumPayouts]
  | succ n ih =>
    have hn : n < totalEpochs := Nat.lt_trans (Nat.lt_succ_self n) hk
    have hneq : (n + 1 == totalEpochs) = false := by
      cases h : (n + 1 == totalEpochs)
      · rfl
      · exfalso
        have : n + 1 = totalEpochs := beq_iff_eq.mp h
        omega
    simp [sumPayouts, epochPayout, hneq, ih hn, Nat.succ_mul]

theorem epoch_payout_sum_conservation (totalAmount totalEpochs : Nat) (hPos : totalEpochs > 0) :
    sumPayouts totalAmount totalEpochs totalEpochs = totalAmount := by
  cases totalEpochs with
  | zero => omega
  | succ n =>
    have hPrefix := sumPayouts_prefix totalAmount (n + 1) n (Nat.lt_succ_self n)
    simp only [sumPayouts, epochPayout, beq_self_eq_true, ite_true, hPrefix]
    have hdiv := Nat.div_add_mod totalAmount (n + 1)
    have hmul : n * (totalAmount / (n + 1)) + (totalAmount / (n + 1)) = (n + 1) * (totalAmount / (n + 1)) := by
      rw [Nat.succ_mul]
    omega

-- Verify standard axioms only across all proved theorems
#print axioms zero_duration_rejection
#print axioms zero_interval_rejection
#print axioms zero_double_claim_per_epoch
#print axioms monotonic_vesting_bound
#print axioms cancel_refund_safety
#print axioms stream_solvency_conservation
#print axioms epoch_payout_sum_conservation

end AnomaStream
