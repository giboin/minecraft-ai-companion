import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:http/http.dart' as http;
import 'package:socket_io_client/socket_io_client.dart' as io;

const _requestTimeout = Duration(seconds: 10);

class MindServerService {
  MindServerService(this.baseUri)
    : _socket = io.io(
        baseUri.toString(),
        io.OptionBuilder()
            .setTransports(['websocket'])
            .disableAutoConnect()
            .build(),
      ) {
    _socket
      ..onConnect((_) => _connectionChanges.add(true))
      ..onDisconnect((_) => _connectionChanges.add(false))
      ..onConnectError((_) => _connectionChanges.add(false));
  }

  final Uri baseUri;
  final io.Socket _socket;
  final _connectionChanges = StreamController<bool>.broadcast();

  bool get isConnected => _socket.connected;

  Stream<bool> get connectionChanges => _connectionChanges.stream;

  void connect() => _socket.connect();

  Stream<Object?> events(String name) {
    final controller = StreamController<Object?>();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The socket gives one argument as it is, and two or more arguments as a
    // list.
    final removeHandler = _socket.on(name, controller.add);
    controller.onCancel = () {
      removeHandler();

      return controller.close();
    };

    return controller.stream;
  }

  void emit(String event, [IList<Object?> arguments = const IList.empty()]) {
    // ignore: mindmine_lints/avoid_comments, a workaround
    // An offline socket keeps the event and sends it at the next connection:
    // a shutdown must not wait for the next server.
    if (!isConnected) return;
    _socket.emit(event, arguments.unlockView);
  }

  Future<Object?> request(
    String event,
    IList<Object?> arguments, {
    Duration timeout = _requestTimeout,
  }) async {
    if (!isConnected) throw StateError('The MindServer is offline');

    // ignore: mindmine_lints/avoid_comments, a workaround
    // The socket does not complete a request when the connection stops
    // before the answer.
    return _socket
        .emitWithAckAsync(event, arguments.unlockView)
        .timeout(timeout);
  }

  Uri resolve(String path) => baseUri.resolve(path);

  Future<String> readText(String path) => http.read(resolve(path));

  Future<void> dispose() {
    _socket.dispose();

    return _connectionChanges.close();
  }
}
