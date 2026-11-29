// Inert test fixture for issue 838.
\u0065val('1')
eval?.('2')
eval/**/('3')
window[name]('x')
Reflect.construct(Function, ['x'])
