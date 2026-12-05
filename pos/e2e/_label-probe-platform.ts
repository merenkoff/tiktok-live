// What `_label-probe.ts` gets in place of `@pos/platform`: the probe draws
// labels and never sends one, so the only symbol the code under test imports
// from the barrel is a printer call that must not be reached.
export function printLabel(): Promise<void> {
  return Promise.reject(new Error('the probe draws labels, it does not print them'));
}
