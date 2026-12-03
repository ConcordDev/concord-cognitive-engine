'use client';

/**
 * CC-UI-01: the Fix pipeline pane in Proof (rail ⌥6, behind NEXT_PUBLIC_CONCORD_CODE_PIPELINE).
 *
 * This is the shell only. It asks the server whether the pipeline is live and says so
 * plainly: "Not connected" only when the Concord Code routes are absent or unreachable,
 * "Turned off" / "Not available" with the server's reason when they answer but the
 * pipeline cannot be used. Nothing else: no sample tickets, no placeholder board. The request composer, ticket board,
 * lanes, change cards and hold bar mount here as their server sides land.
 */

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { checkPipeline, type PipelineConnection } from './pipelineFlag';

export default function PipelinePane() {
  const [conn, setConn] = useState<PipelineConnection>({ state: 'checking' });
  const check = useCallback(async () => {
    setConn({ state: 'checking' });
    setConn(await checkPipeline());
  }, []);
  // First check: the state already starts as 'checking', so only the answer is set here.
  useEffect(() => { let live = true; void checkPipeline().then((c) => { if (live) setConn(c); }); return () => { live = false; }; }, []);

  return (
    <div className="flex h-full flex-col" data-testid="pf-pipeline-pane">
      <section className="border-b pf-rule p-2">
        <p className="pf-label">Fix pipeline</p>
        <p className="pt-1 text-[12px] pf-faint">Turn a request into tickets, fix them in lanes, check each fix with its pin test on your device, then hold or release the batch.</p>
      </section>
      <section className="p-2" aria-live="polite">
        {conn.state === 'checking' && <p className="text-[12px] pf-faint" role="status">Checking the pipeline…</p>}
        {conn.state === 'not-connected' && (
          <div data-testid="pf-pipeline-not-connected">
            <p className="text-[12px]">Not connected.</p>
            <p className="pt-1 text-[12px] pf-faint">{conn.reason}</p>
            <button type="button" className="pf-btn mt-2 inline-flex items-center gap-1 text-[12px]" onClick={() => void check()}>
              <RefreshCw className="h-3 w-3" aria-hidden /> Check again
            </button>
          </div>
        )}
        {conn.state === 'unavailable' && (
          <div data-testid="pf-pipeline-unavailable">
            <p className="text-[12px]">{conn.label}</p>
            <p className="pt-1 text-[12px] pf-faint">{conn.reason}</p>
            <button type="button" className="pf-btn mt-2 inline-flex items-center gap-1 text-[12px]" onClick={() => void check()}>
              <RefreshCw className="h-3 w-3" aria-hidden /> Check again
            </button>
          </div>
        )}
        {conn.state === 'connected' && (
          <div data-testid="pf-pipeline-connected">
            <p className="text-[12px]">Connected.</p>
            <p className="pt-1 text-[12px] pf-faint">
              {conn.detail.runner ? 'Tests run on your device.' : `Device runs are off${conn.detail.reason ? `: ${conn.detail.reason}` : '.'}`}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
