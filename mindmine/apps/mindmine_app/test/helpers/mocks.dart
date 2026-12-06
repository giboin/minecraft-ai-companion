import 'dart:async';
import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_service.dart';
import 'package:mocktail/mocktail.dart';

final testItemIcon = MemoryImage(
  base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGOYNWsp'
    'EDFAKAAzngdlNmhgEQAAAABJRU5ErkJggg==',
  ),
);

class MockLocalStorageService extends Mock implements LocalStorageService {}

MockLocalStorageService buildMockLocalStorageService({int helloCount = 0}) {
  final mock = MockLocalStorageService();
  when(mock.readHelloCount).thenReturn(helloCount);
  when(() => mock.writeHelloCount(any())).thenReturn(null);
  when(mock.clear).thenReturn(null);

  return mock;
}

class FakeMindServerService implements MindServerService {
  FakeMindServerService({
    this.isConnected = true,
    this._responses = const IMap.empty(),
    this.texts = const IMap.empty(),
  });

  final IMap<String, String> texts;
  final emittedEvents = <List<Object?>>[];

  @override
  final Uri baseUri = Uri.parse('http://localhost:8080');

  @override
  bool isConnected;

  IMap<String, Object?> _responses;
  final _receivedEvents = <String, StreamController<Object?>>{};
  final _connectionChanges = StreamController<bool>.broadcast();

  void respond(String event, Object? answer) =>
      _responses = _responses.add(event, answer);

  @override
  Stream<bool> get connectionChanges => _connectionChanges.stream;

  void changeConnection({required bool isConnected}) {
    this.isConnected = isConnected;
    _connectionChanges.add(isConnected);
  }

  void receive(String event, Object? data) => _eventsOf(event).add(data);

  StreamController<Object?> _eventsOf(String name) =>
      _receivedEvents.putIfAbsent(name, StreamController<Object?>.broadcast);

  @override
  void connect() {}

  @override
  Stream<Object?> events(String name) => _eventsOf(name).stream;

  @override
  void emit(String event, [IList<Object?> arguments = const IList.empty()]) {
    if (isConnected) emittedEvents.add([event, ...arguments]);
  }

  @override
  Future<Object?> request(
    String event,
    IList<Object?> arguments, {
    Duration timeout = const Duration(seconds: 10),
  }) async {
    if (!isConnected) throw StateError('The MindServer is offline');
    emittedEvents.add([event, ...arguments]);

    return _responses[event];
  }

  @override
  Uri resolve(String path) => baseUri.resolve(path);

  @override
  Future<String> readText(String path) async =>
      texts[path] ?? (throw StateError('No text at $path'));

  @override
  Future<void> dispose() async {
    await _connectionChanges.close();
    await Future.wait(_receivedEvents.values.map((events) => events.close()));
  }
}
