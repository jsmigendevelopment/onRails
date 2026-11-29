// Inert test fixture for issue 861: a real arrow function in a timer passes, beside a decoder.
const text = atob('aGVsbG8=')
setTimeout((a, b) => run(a, b), 5)
setTimeout(( ) => show(text), 5)
setTimeout(async (a) => show(a), 5)
