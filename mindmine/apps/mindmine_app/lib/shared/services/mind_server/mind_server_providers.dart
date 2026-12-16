import 'package:flutter/painting.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_service.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'mind_server_providers.g.dart';

@Riverpod(keepAlive: true)
Uri mindServerUri(Ref _) =>
    throw StateError('The bootstrap of the app gives the MindServer URI');

@Riverpod(keepAlive: true)
MindServerService mindServerService(Ref ref) {
  final service = MindServerService(ref.watch(mindServerUriProvider))
    ..connect();
  ref.onDispose(service.dispose);

  return service;
}

@Riverpod(keepAlive: true)
Stream<bool> mindServerConnection(Ref ref) async* {
  final service = ref.watch(mindServerServiceProvider);
  yield service.isConnected;
  yield* service.connectionChanges;
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The route reads the version of the bot it names: an unknown one is the
// oldest.
const _anyAgent = '_';

@riverpod
ImageProvider itemIcon(
  Ref ref, {
  required String? agentName,
  required String itemName,
}) {
  final iconUri = ref
      .watch(mindServerServiceProvider)
      .resolve('/assets/item/${agentName ?? _anyAgent}/$itemName.png');

  return NetworkImage('$iconUri');
}
