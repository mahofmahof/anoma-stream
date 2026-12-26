import React, { useEffect, useState } from 'react';
import { shortHex } from './utils/anomaCrypto.js';
import { createJudgeDemo } from './utils/judgeDemo.js';

const STEPS = ['Public payroll', 'Shielded intent', 'Relayer claim', 'Safe cancellation'];
const STEP_MS = 15_000 / STEPS.length;

export default function JudgeDemo() {
  const [demo, setDemo] = useState(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step === STEPS.length - 1) setPlaying(false);
      else setStep(step + 1);
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [demo, playing, step]);

  function start() {
    setDemo(createJudgeDemo());
    setStep(0);
    setPlaying(true);
  }

  function navigate(index) {
    setPlaying(false);
    setStep(index);
  }

  return (
    <section className="judge-demo" aria-labelledby="judge-demo-title">
      <div className="judge-demo-header">
        <div>
          <p className="judge-demo-kicker">JUDGE WALKTHROUGH · LOCAL SIMULATION</p>
          <h2 id="judge-demo-title">What does private payroll hide?</h2>
          <p>Four steps in 15 seconds. No wallet, transactions, or real funds.</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={start}>Run 15s Judge Demo</button>
      </div>
      {demo && (
        <>
          <ol className="judge-demo-steps" aria-label="Demo steps">
            {STEPS.map((label, index) => (
              <li key={label}>
                <button type="button" aria-current={step === index ? 'step' : undefined} onClick={() => navigate(index)}>
                  {index + 1}. {label}
                </button>
              </li>
            ))}
          </ol>
          <div className="judge-demo-scene" aria-live="polite" aria-atomic="true">
            <h3>{step + 1} / {STEPS.length} · {STEPS[step]}</h3>
            {step === 0 && <>
              <p>With a public stream, anyone can match a wallet address to its salary and pay schedule.</p>
              <dl><div><dt>Employee wallet</dt><dd><code>{demo.recipient}</code></dd></div>
                <div><dt>Public salary</dt><dd>{String(demo.deposit)} wei over 3 weeks (toy amount)</dd></div></dl>
            </>}
            {step === 1 && <>
              <p>The browser creates an AnomaPay shielded intent commitment. The vault stores no recipient address; the deposit and schedule are still public.</p>
              <dl><div><dt>Published commitment</dt><dd><code title={demo.commitment}>{shortHex(demo.commitment)}</code></dd></div>
                <div><dt>Recipient at creation</dt><dd>Not published</dd></div></dl>
            </>}
            {step === 2 && <>
              <p>A relayer submits the first weekly claim and pays gas. Funds go to the intended wallet. The recipient and claim data become public at claim time.</p>
              <dl><div><dt>Week 1 payout</dt><dd>{String(demo.firstClaim.paid)} wei</dd></div>
                <div><dt>Replay attempt</dt><dd>{demo.replay.accepted ? 'Accepted' : 'Blocked'}: {demo.replay.epochSpent && demo.replay.nullifierSpent ? 'epoch and one-use nullifier already spent' : 'claim rejected'}</dd></div></dl>
            </>}
            {step === 3 && <>
              <p>Cancel after week 2. Week 2 stays claimable; only week 3 is refunded, including its {String(demo.remainder)} wei division remainder.</p>
              <dl><div><dt>Already paid</dt><dd>{String(demo.paid)} wei</dd></div>
                <div><dt>Still claimable</dt><dd>{String(demo.claimable)} wei</dd></div>
                <div><dt>Refunded</dt><dd>{String(demo.refunded)} wei</dd></div>
                <div><dt>Dust left behind</dt><dd>{String(demo.deposit - demo.paid - demo.claimable - demo.refunded)} wei</dd></div></dl>
            </>}
          </div>
          <div className="judge-demo-controls">
            <button className="btn btn-secondary" type="button" onClick={() => navigate(step - 1)} disabled={step === 0}>Back</button>
            {playing && <button className="btn btn-secondary" type="button" onClick={() => setPlaying(false)}>Pause</button>}
            <button className="btn btn-secondary" type="button" onClick={() => navigate(step + 1)} disabled={step === STEPS.length - 1}>Next</button>
          </div>
        </>
      )}
    </section>
  );
}
