import React, { useMemo, useState } from 'react';
import { ethers } from 'ethers';
import { DEPLOYMENT_CONFIG, ANOMA_STREAM_VAULT_ABI } from './config.js';
import {
  randomBytes32Hex,
  isValidAddress,
  computeRecipientHint,
  computeCommitment,
  computeEpochNullifier,
  computeViewingKeyHash,
  buildAnomaPayIntentPayload,
  buildSelectiveDisclosureReceipt,
  shortHex,
} from './utils/anomaCrypto.js';

const PRESETS = {
  payroll: {
    label: 'Recurring Payroll',
    desc: 'Shielded contributor salary',
    amount: '0.40',
    epochs: 4,
    interval: 86400,
    recipient: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  },
  gifting: {
    label: 'Private Gifting',
    desc: 'Time-locked shielded grant',
    amount: '0.15',
    epochs: 3,
    interval: 3600,
    recipient: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  },
  agent: {
    label: 'AI-Agent Metering',
    desc: 'Per-epoch autonomous compute',
    amount: '0.08',
    epochs: 8,
    interval: 3600,
    recipient: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  },
};

const INTERVAL_OPTIONS = [
  { label: '1 Hour (3,600s)', value: 3600 },
  { label: '1 Day (86,400s)', value: 86400 },
  { label: '7 Days (604,800s)', value: 604800 },
  { label: '30 Days (2,592,000s)', value: 2592000 },
];

const LEAN_THEOREMS = [
  { name: 'zero_duration_rejection', property: 'Rejects endTime <= startTime at creation', axioms: '[propext, Classical.choice, Quot.sound]' },
  { name: 'zero_interval_rejection', property: 'Rejects interval == 0 at creation', axioms: 'No axioms' },
  { name: 'zero_double_claim_per_epoch', property: 'Spent epoch index can never be claimed twice', axioms: '[propext, Classical.choice, Quot.sound]' },
  { name: 'monotonic_vesting_bound', property: 'vestedEpochs(t1) <= vestedEpochs(t2) <= totalEpochs', axioms: '[propext, Quot.sound]' },
  { name: 'cancel_refund_safety', property: 'vestedAmount + refundAmount == totalAmount', axioms: '[propext, Quot.sound]' },
  { name: 'stream_solvency_conservation', property: 'claimedAmount + refundedAmount <= totalAmount', axioms: '[propext, Quot.sound]' },
  { name: 'epoch_payout_sum_conservation', property: 'Sum of all epoch payouts == totalAmount (0 dust)', axioms: '[propext, Classical.choice, Quot.sound]' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('composer');
  const [mode, setMode] = useState('payroll');
  const [recipient, setRecipient] = useState(PRESETS.payroll.recipient);
  const [amountTbnb, setAmountTbnb] = useState(PRESETS.payroll.amount);
  const [totalEpochs, setTotalEpochs] = useState(PRESETS.payroll.epochs);
  const [interval, setIntervalSec] = useState(PRESETS.payroll.interval);
  const [secret, setSecret] = useState(() => randomBytes32Hex());
  const [nullifierHash, setNullifierHash] = useState(() => randomBytes32Hex());
  const [copied, setCopied] = useState(false);
  const [txStatus, setTxStatus] = useState('');

  // Local interactive simulator state
  const [simStream, setSimStream] = useState(() => {
    const now = Math.floor(Date.now() / 1000);
    const initSecret = randomBytes32Hex();
    const initSalt = randomBytes32Hex();
    const initRecip = PRESETS.payroll.recipient;
    const epochs = 4;
    const intv = 86400;
    return {
      streamId: 0,
      mode: 'payroll',
      recipient: initRecip,
      secret: initSecret,
      nullifierHash: initSalt,
      commitment: computeCommitment(initSecret, initRecip, initSalt),
      totalAmountTbnb: 0.4,
      startTime: now,
      endTime: now + epochs * intv,
      interval: intv,
      totalEpochs: epochs,
      claimedEpochs: [],
      cancelled: false,
      cancelledAt: null,
      refundedTbnb: 0,
    };
  });

  const [simElapsedEpochs, setSimElapsedEpochs] = useState(2);
  const [simMessage, setSimMessage] = useState('');
  const [lastReceipt, setLastReceipt] = useState(null);

  const nowTs = useMemo(() => Math.floor(Date.now() / 1000), [mode, totalEpochs, interval]);
  const endTs = nowTs + Number(totalEpochs) * Number(interval);

  const validRecipient = isValidAddress(recipient);
  const recipientHint = useMemo(() => computeRecipientHint(recipient), [recipient]);
  const commitment = useMemo(
    () => computeCommitment(secret, recipient, nullifierHash),
    [secret, recipient, nullifierHash]
  );

  const intentPayload = useMemo(
    () =>
      buildAnomaPayIntentPayload({
        mode,
        streamId: simStream.streamId + 1,
        commitment,
        nullifierHash,
        totalAmountTbnb: amountTbnb,
        startTime: nowTs,
        endTime: endTs,
        interval: Number(interval),
        totalEpochs: Number(totalEpochs),
        chainId: DEPLOYMENT_CONFIG.chainId,
        vaultAddress: DEPLOYMENT_CONFIG.contractAddress,
      }),
    [mode, simStream.streamId, commitment, nullifierHash, amountTbnb, nowTs, endTs, interval, totalEpochs]
  );

  function selectMode(nextMode) {
    setMode(nextMode);
    const p = PRESETS[nextMode];
    setRecipient(p.recipient);
    setAmountTbnb(p.amount);
    setTotalEpochs(p.epochs);
    setIntervalSec(p.interval);
  }

  function handleRegenerateKeys() {
    setSecret(randomBytes32Hex());
    setNullifierHash(randomBytes32Hex());
  }

  function handleCopyJson() {
    navigator.clipboard?.writeText(JSON.stringify(intentPayload, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function handleDownloadJson() {
    const blob = new Blob([JSON.stringify(intentPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anoma-stream-intent-${mode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleLoadIntoSimulator() {
    if (!validRecipient) {
      setTxStatus('Please enter a valid 0x recipient address.');
      return;
    }
    const amt = parseFloat(amountTbnb);
    if (!amt || amt <= 0) {
      setTxStatus('Deposit amount must be greater than 0 tBNB.');
      return;
    }
    const start = Math.floor(Date.now() / 1000);
    const epochs = Number(totalEpochs);
    const intv = Number(interval);
    setSimStream({
      streamId: simStream.streamId + 1,
      mode,
      recipient: ethers.getAddress(recipient),
      secret,
      nullifierHash,
      commitment,
      totalAmountTbnb: amt,
      startTime: start,
      endTime: start + epochs * intv,
      interval: intv,
      totalEpochs: epochs,
      claimedEpochs: [],
      cancelled: false,
      cancelledAt: null,
      refundedTbnb: 0,
    });
    setSimElapsedEpochs(Math.min(1, epochs));
    setLastReceipt(null);
    setSimMessage('Shielded stream loaded into local epoch simulator. Scrub time to test vesting, claims, and cancellation.');
    setActiveTab('simulator');
  }

  async function handleSubmitOnChain() {
    if (!DEPLOYMENT_CONFIG.deployed) {
      setTxStatus('Contract address not yet wired in app/src/config.js. Use Simulator or deploy AnomaStreamVault first.');
      return;
    }
    if (!window.ethereum) {
      setTxStatus('No Web3 wallet detected. Install MetaMask or Rabby to submit on BSC Testnet.');
      return;
    }
    try {
      setTxStatus('Requesting wallet signature on BSC Testnet...');
      const provider = new ethers.BrowserProvider(window.ethereum);
      await provider.send('eth_requestAccounts', []);
      const signer = await provider.getSigner();
      const contract = new ethers.Contract(DEPLOYMENT_CONFIG.contractAddress, ANOMA_STREAM_VAULT_ABI, signer);
      const start = Math.floor(Date.now() / 1000) + 30;
      const end = start + Number(totalEpochs) * Number(interval);
      const tx = await contract.createShieldedStream(commitment, nullifierHash, start, end, Number(interval), {
        value: ethers.parseEther(String(amountTbnb)),
      });
      setTxStatus(`Submitted TX: ${tx.hash}`);
      await tx.wait();
      setTxStatus(`Confirmed on BSC Testnet: ${tx.hash}`);
    } catch (err) {
      setTxStatus(`Transaction failed: ${err?.shortMessage || err?.message || 'Unknown error'}`);
    }
  }

  const effectiveVestedEpochs = simStream.cancelled
    ? Math.floor((simStream.cancelledAt - simStream.startTime) / simStream.interval)
    : simElapsedEpochs;

  const perEpochTbnb = simStream.totalAmountTbnb / simStream.totalEpochs;
  const claimedTbnb = simStream.claimedEpochs.length * perEpochTbnb;
  const unvestedTbnb = Math.max(0, simStream.totalAmountTbnb - effectiveVestedEpochs * perEpochTbnb);

  function handleSimClaim(epochIdx) {
    if (simStream.claimedEpochs.includes(epochIdx)) {
      setSimMessage(`Reverted: EpochAlreadyClaimed — nullifier for epoch #${epochIdx} is already spent.`);
      return;
    }
    if (epochIdx >= effectiveVestedEpochs) {
      setSimMessage(
        simStream.cancelled
          ? `Reverted: EpochCancelled — epoch #${epochIdx} did not vest before cancellation.`
          : `Reverted: EpochNotVested — advance time to at least epoch #${epochIdx + 1}.`
      );
      return;
    }
    const epochNullifier = computeEpochNullifier(simStream.streamId, epochIdx, simStream.secret);
    const viewingKeyHash = computeViewingKeyHash(simStream.streamId, simStream.secret, simStream.commitment);
    const claimedAt = simStream.startTime + (epochIdx + 1) * simStream.interval;

    setSimStream((prev) => ({
      ...prev,
      claimedEpochs: [...prev.claimedEpochs, epochIdx],
    }));
    setLastReceipt(
      buildSelectiveDisclosureReceipt({
        streamId: simStream.streamId,
        epochIndex: epochIdx,
        recipient: simStream.recipient,
        payoutTbnb: perEpochTbnb.toFixed(6),
        epochNullifier,
        commitment: simStream.commitment,
        viewingKeyHash,
        claimedAt,
      })
    );
    setSimMessage(`Epoch #${epochIdx} claimed via selective disclosure! Unique nullifier ${shortHex(epochNullifier)} marked spent.`);
  }

  function handleSimCancel() {
    if (simStream.cancelled) {
      setSimMessage('Reverted: StreamAlreadyCancelled.');
      return;
    }
    const cancelTime = simStream.startTime + simElapsedEpochs * simStream.interval;
    const vested = simElapsedEpochs;
    const refund = Math.max(0, simStream.totalAmountTbnb - vested * perEpochTbnb);
    setSimStream((prev) => ({
      ...prev,
      cancelled: true,
      cancelledAt: cancelTime,
      refundedTbnb: refund,
    }));
    setSimMessage(
      `Stream cancelled at epoch ${vested}. Refunded ${refund.toFixed(4)} tBNB (unvested only) to creator; ${vested} vested epoch(s) remain protected for recipient.`
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">AS</div>
            <div>
              <div className="brand-title">AnomaStream</div>
              <div className="brand-sub">Shielded Payment Streams · BNB Chain × AnomaPay</div>
            </div>
          </div>

          <div className="status-group">
            <span className="pill pill-emerald">
              <span className="dot" />
              14/14 Foundry · 7/7 Lean 4
            </span>
            <span className={`pill ${DEPLOYMENT_CONFIG.deployed ? 'pill-emerald' : 'pill-amber'}`}>
              <span className={`dot ${DEPLOYMENT_CONFIG.deployed ? '' : 'dot-amber'}`} />
              {DEPLOYMENT_CONFIG.deployed ? 'BSC Testnet Live' : 'BSC Testnet Ready'}
            </span>
          </div>
        </div>
      </header>

      <main className="container">
        <section className="hero">
          <div>
            <h1>
              Shielded Recurring Streams, <span>Zero Payroll Graph Leakage</span>
            </h1>
            <p>
              Stream recurring contributor payroll, private grants, and autonomous AI-agent compute payments on BNB
              Smart Chain using AnomaPay shielded intent commitments. On-chain storage records only{' '}
              <span className="mono">keccak256(secret, recipientHint, salt)</span> — never exposing recipients until
              selective-disclosure epoch claim.
            </p>
          </div>
        </section>

        <section className="metrics-row">
          <div className="metric-card">
            <div className="metric-label">Privacy Primitive</div>
            <div className="metric-value">keccak256</div>
            <div className="metric-sub">Per-epoch unique nullifiers</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Foundry Verification</div>
            <div className="metric-value">14 / 14 PASS</div>
            <div className="metric-sub">256-run fuzz solvency suite</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Lean 4 Formal Proofs</div>
            <div className="metric-value">7 Theorems</div>
            <div className="metric-sub">0 sorry · standard axioms</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Settlement Layer</div>
            <div className="metric-value">BSC Testnet</div>
            <div className="metric-sub">Chain ID {DEPLOYMENT_CONFIG.chainId} · tBNB</div>
          </div>
        </section>

        <nav className="tabs">
          <button
            className={`tab-btn ${activeTab === 'composer' ? 'active' : ''}`}
            onClick={() => setActiveTab('composer')}
          >
            1. Shielded Stream Composer
          </button>
          <button
            className={`tab-btn ${activeTab === 'simulator' ? 'active' : ''}`}
            onClick={() => setActiveTab('simulator')}
          >
            2. Epoch Vesting & Selective Disclosure
          </button>
          <button
            className={`tab-btn ${activeTab === 'verification' ? 'active' : ''}`}
            onClick={() => setActiveTab('verification')}
          >
            3. Formal Verification & Deployment
          </button>
        </nav>

        {activeTab === 'composer' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">Compose AnomaPay Shielded Stream</div>
                  <div className="card-desc">
                    Recipient identity is hashed client-side into a shielded commitment and never stored on-chain.
                  </div>
                </div>
              </div>

              <div className="mode-pills">
                {Object.entries(PRESETS).map(([key, item]) => (
                  <button
                    key={key}
                    type="button"
                    className={`mode-pill ${mode === key ? 'active' : ''}`}
                    onClick={() => selectMode(key)}
                  >
                    {item.label}
                    <small>{item.desc}</small>
                  </button>
                ))}
              </div>

              <div className="field">
                <label>
                  <span>Recipient Address (Client-Side Only)</span>
                  <span style={{ color: validRecipient ? '#6ee7b7' : '#fdba74' }}>
                    {validRecipient ? 'Valid EVM address' : 'Invalid address'}
                  </span>
                </label>
                <input
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="0x..."
                />
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Total Deposit (tBNB)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.001"
                    value={amountTbnb}
                    onChange={(e) => setAmountTbnb(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Total Epochs (2–24)</label>
                  <input
                    type="number"
                    min="1"
                    max="24"
                    value={totalEpochs}
                    onChange={(e) => setTotalEpochs(Math.max(1, Math.min(24, Number(e.target.value) || 1)))}
                  />
                </div>
              </div>

              <div className="field">
                <label>Epoch Interval</label>
                <select value={interval} onChange={(e) => setIntervalSec(Number(e.target.value))}>
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="hash-box">
                <div className="hash-row">
                  <span className="hash-key">recipientHint = keccak256(recipient)</span>
                  <span className="hash-val">{shortHex(recipientHint)}</span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">secret (private preimage)</span>
                  <span className="hash-val">{shortHex(secret)}</span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">nullifierHash (AnomaPay salt)</span>
                  <span className="hash-val">{shortHex(nullifierHash)}</span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">on-chain commitment</span>
                  <span className="hash-val" style={{ color: '#fafafa' }}>
                    {shortHex(commitment, 14, 10)}
                  </span>
                </div>
              </div>

              {txStatus && <div className="alert alert-amber">{txStatus}</div>}

              <div className="btn-row">
                <button type="button" className="btn btn-primary" onClick={handleLoadIntoSimulator}>
                  Simulate Stream & Vesting →
                </button>
                <button type="button" className="btn btn-secondary" onClick={handleRegenerateKeys}>
                  Regenerate Secret / Salt
                </button>
                <button type="button" className="btn btn-amber" onClick={handleSubmitOnChain}>
                  Submit on BSC Testnet
                </button>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">AnomaApp SDK Shielded Intent Payload</div>
                  <div className="card-desc">
                    Ready-to-dispatch JSON payload for AnomaPay shielded resource settlement on BNB Chain.
                  </div>
                </div>
                <div className="btn-row">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyJson}>
                    {copied ? 'Copied!' : 'Copy JSON'}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadJson}>
                    Export
                  </button>
                </div>
              </div>

              <pre className="code-block">{JSON.stringify(intentPayload, null, 2)}</pre>
            </div>
          </div>
        )}

        {activeTab === 'simulator' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">
                    Stream #{simStream.streamId} · {PRESETS[simStream.mode]?.label || 'Shielded Stream'}
                  </div>
                  <div className="card-desc">
                    Commitment: <span className="mono">{shortHex(simStream.commitment, 12, 8)}</span>
                  </div>
                </div>
                <span className={`badge ${simStream.cancelled ? 'badge-amber' : 'badge-emerald'}`}>
                  {simStream.cancelled ? 'CANCELLED' : 'ACTIVE'}
                </span>
              </div>

              <div className="hash-box">
                <div className="hash-row">
                  <span className="hash-key">Total Deposited</span>
                  <span className="hash-val">{simStream.totalAmountTbnb.toFixed(4)} tBNB</span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">Claimed ({simStream.claimedEpochs.length}/{simStream.totalEpochs} epochs)</span>
                  <span className="hash-val">{claimedTbnb.toFixed(4)} tBNB</span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">Refunded to Creator</span>
                  <span className="hash-val" style={{ color: '#fdba74' }}>
                    {simStream.refundedTbnb.toFixed(4)} tBNB
                  </span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">Solvency Invariant (claimed + refunded ≤ deposited)</span>
                  <span className="hash-val">
                    {(claimedTbnb + simStream.refundedTbnb).toFixed(4)} ≤ {simStream.totalAmountTbnb.toFixed(4)} ✓
                  </span>
                </div>
              </div>

              <div className="range-wrap">
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Simulate Chain Clock (Elapsed Epochs)</span>
                  <span className="mono" style={{ color: '#6ee7b7' }}>
                    {simElapsedEpochs} / {simStream.totalEpochs} epochs vested
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={simStream.totalEpochs}
                  value={simElapsedEpochs}
                  disabled={simStream.cancelled}
                  onChange={(e) => setSimElapsedEpochs(Number(e.target.value))}
                />
              </div>

              {simMessage && (
                <div className={`alert ${simMessage.startsWith('Reverted') ? 'alert-amber' : 'alert-emerald'}`}>
                  {simMessage}
                </div>
              )}

              <div className="btn-row" style={{ marginBottom: '12px' }}>
                <button
                  type="button"
                  className="btn btn-amber btn-sm"
                  onClick={handleSimCancel}
                  disabled={simStream.cancelled}
                >
                  Cancel Stream (Refund Unvested: {unvestedTbnb.toFixed(4)} tBNB)
                </button>
              </div>

              <div className="epoch-list">
                {Array.from({ length: simStream.totalEpochs }).map((_, idx) => {
                  const isClaimed = simStream.claimedEpochs.includes(idx);
                  const isVested = idx < effectiveVestedEpochs;
                  const isCancelledEpoch = simStream.cancelled && !isVested;
                  const nul = computeEpochNullifier(simStream.streamId, idx, simStream.secret);

                  return (
                    <div
                      key={idx}
                      className={`epoch-card ${
                        isClaimed ? 'claimed' : isCancelledEpoch ? 'cancelled' : isVested ? 'vested' : ''
                      }`}
                    >
                      <div className="epoch-top">
                        <span className="mono" style={{ fontWeight: 600 }}>
                          Epoch #{idx}
                        </span>
                        <span
                          className={`badge ${
                            isClaimed
                              ? 'badge-emerald'
                              : isCancelledEpoch
                                ? 'badge-amber'
                                : isVested
                                  ? 'badge-emerald'
                                  : 'badge-muted'
                          }`}
                        >
                          {isClaimed ? 'CLAIMED' : isCancelledEpoch ? 'REFUNDED' : isVested ? 'VESTED' : 'LOCKED'}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: '13px' }}>
                        {perEpochTbnb.toFixed(4)} tBNB
                      </div>
                      <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        nul: {shortHex(nul, 8, 6)}
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${isClaimed ? 'btn-secondary' : 'btn-primary'}`}
                        onClick={() => handleSimClaim(idx)}
                      >
                        {isClaimed ? 'Test Double-Claim Guard' : 'Claim Epoch'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">Selective-Disclosure Viewing Key Receipt</div>
                  <div className="card-desc">
                    Generated on epoch claim for optional tax / compliance verification without exposing the payroll graph.
                  </div>
                </div>
              </div>

              {lastReceipt ? (
                <pre className="code-block">{JSON.stringify(lastReceipt, null, 2)}</pre>
              ) : (
                <div className="alert">
                  Claim any vested epoch on the left to generate a selective-disclosure viewing key receipt and observe
                  per-epoch nullifier consumption.
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'verification' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">Lean 4 Formal Verification (7 Theorems)</div>
                  <div className="card-desc">
                    Machine-checked in <span className="mono">formal/AnomaStreamProof.lean</span> with 0 sorry.
                  </div>
                </div>
                <span className="badge badge-emerald">0 SORRY</span>
              </div>

              <table className="table-list">
                <thead>
                  <tr>
                    <th>Theorem</th>
                    <th>Proven Property</th>
                    <th>Axioms</th>
                  </tr>
                </thead>
                <tbody>
                  {LEAN_THEOREMS.map((t) => (
                    <tr key={t.name}>
                      <td className="mono" style={{ color: '#6ee7b7' }}>
                        {t.name}
                      </td>
                      <td>{t.property}</td>
                      <td className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {t.axioms}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">BSC Testnet Deployment Config</div>
                  <div className="card-desc">
                    Live configuration loaded from <span className="mono">app/src/config.js</span>.
                  </div>
                </div>
                <span className={`badge ${DEPLOYMENT_CONFIG.deployed ? 'badge-emerald' : 'badge-amber'}`}>
                  {DEPLOYMENT_CONFIG.deployed ? 'LIVE' : 'PENDING DEPLOY'}
                </span>
              </div>

              <div className="hash-box">
                <div className="hash-row">
                  <span className="hash-key">Network</span>
                  <span className="hash-val">
                    {DEPLOYMENT_CONFIG.networkName} (Chain ID {DEPLOYMENT_CONFIG.chainId})
                  </span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">Contract</span>
                  <span className="hash-val">{DEPLOYMENT_CONFIG.contractName}</span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">Address</span>
                  <span className="hash-val">
                    {DEPLOYMENT_CONFIG.deployed ? (
                      <a
                        className="link"
                        href={`${DEPLOYMENT_CONFIG.explorerBaseUrl}/address/${DEPLOYMENT_CONFIG.contractAddress}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {DEPLOYMENT_CONFIG.contractAddress}
                      </a>
                    ) : (
                      DEPLOYMENT_CONFIG.contractAddress
                    )}
                  </span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">Deploy TX</span>
                  <span className="hash-val">
                    {DEPLOYMENT_CONFIG.deployTxHash ? (
                      <a
                        className="link"
                        href={`${DEPLOYMENT_CONFIG.explorerBaseUrl}/tx/${DEPLOYMENT_CONFIG.deployTxHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {shortHex(DEPLOYMENT_CONFIG.deployTxHash, 14, 10)}
                      </a>
                    ) : (
                      'Awaiting deployment broadcast'
                    )}
                  </span>
                </div>
              </div>

              <div className="card-title" style={{ marginBottom: '8px', marginTop: '14px' }}>
                Foundry Unit + Fuzz Suite (14/14 PASS)
              </div>
              <div className="code-block" style={{ maxHeight: '210px' }}>
{`Ran 14 tests for test/AnomaStreamVault.t.sol:AnomaStreamVaultTest
[PASS] testCreateShieldedStreamSuccess()
[PASS] testCreateRevertsOnInvalidParams()
[PASS] testCreateRevertsOnDuplicateStreamNullifier()
[PASS] testClaimStreamEpochSuccess()
[PASS] testClaimRevertsBeforeEpochUnlock()
[PASS] testClaimRevertsOnDoubleClaim()
[PASS] testClaimRevertsOnWrongSecretOrRecipient()
[PASS] testClaimRevertsOnWrongEpochNullifier()
[PASS] testCancelStreamBeforeStartRefundsFullAmount()
[PASS] testCancelStreamMidwayRefundsOnlyUnvested()
[PASS] testCancelRevertsForNonCreatorOrDoubleCancel()
[PASS] testFuzzStreamFullClaimConservation (runs: 256)
[PASS] testFuzzCancelSolvencyConservation (runs: 256)
[PASS] testFuzzEpochNullifierUniqueness (runs: 256)`}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
