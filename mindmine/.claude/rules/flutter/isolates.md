---
paths: "**/*.dart"
---

# Isolates

- **long input and output** a loop that reads many small events (a
  download, a big file, a busy socket) runs in its own isolate
  (`Isolate.run`). The isolate sends only the progress, at a low rate (one
  message for each 8 MB). On the main isolate, each chunk is one task of the
  loop of the user interface. On Linux, a download in chunks of 5 KB on the
  main isolate stayed at 2 MB/s, when the network gave 30 MB/s and the CPU
  did nothing. Example: `model_downloader.dart` of the app.
- **what goes to the isolate** an isolate refuses a port, a socket and a
  client that holds an open connection. Give it a function that makes the
  client (`http.Client.new`), not the client.
- **closure of an async function** a closure in an `async` or `async*`
  function holds the variables of this function, also a `ReceivePort`
  that it does not use. Then the isolate refuses the closure. Make the
  closure in a top-level function that gets only the values to send.
