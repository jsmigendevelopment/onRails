// Inert test fixture for issue 838.
setTimeout("run()", 10)
setInterval(code + ';', 1)
