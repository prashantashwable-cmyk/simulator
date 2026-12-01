import { Film } from 'lucide-react';
import { GlassPanel, Unavailable } from '../components/ui';

export default function Cinema() {
  return (
    <div className="mx-auto max-w-3xl space-y-3 px-3 py-3" data-testid="screen-cinema">
      <h1 className="font-display text-2xl font-bold">AIEC Cinematic Studio</h1>
      <GlassPanel title="Long-form vertical movie pipeline" icon={Film}>
        <Unavailable>The cinematic pipeline is being built in the next milestone of this branch.</Unavailable>
      </GlassPanel>
    </div>
  );
}
