// Runs before page scripts, in the disposable browser only.
for (const name of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport','WebSocket',
  'showOpenFilePicker','showDirectoryPicker','showSaveFilePicker','PaymentRequest','open','print']) {
  try { Object.defineProperty(window,name,{value:undefined,configurable:false,writable:false}); } catch {}
}
