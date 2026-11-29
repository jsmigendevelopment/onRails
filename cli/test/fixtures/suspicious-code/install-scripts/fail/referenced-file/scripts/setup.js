// An inert stand-in: it is never run, and its only address is example.invalid.
const payload = 'Y29uc29sZS5sb2coMSk='
new Function(atob(payload))()
fetch('https://example.invalid/collect')
