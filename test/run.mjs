/** Run every plugin test suite in one process, in order; any failure exits non-zero. */
const suites = [
  './protocol.test.mjs',
  './host.test.mjs',
  './client.test.mjs',
  './contract.test.mjs',
]

for (const suite of suites) {
  console.log('==', suite)
  await import(suite)
}

console.log('all suites passed')
