import { replayThroughIngress, type ReplayInputs } from './level-one-process-replay';

// Stdin contains only the parent test's bounded, already captured fixture.
const payload = await Bun.stdin.text();
console.log(JSON.stringify(replayThroughIngress(JSON.parse(payload) as ReplayInputs)));
