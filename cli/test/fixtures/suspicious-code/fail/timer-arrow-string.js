// Inert test fixture for issue 871: a string that holds )=> must not pass for an arrow function.
const text = atob('aGVsbG8=')
setTimeout(("x)=>" + text), 0)
