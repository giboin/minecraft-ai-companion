import 'dart:async';

import 'package:async/async.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/domain/models/game_world.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_settings_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_state_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/game_world_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/profile_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';
import 'package:mindmine/modules/agents/infra/browser_opener.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_service.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'agents_providers.g.dart';

const _settingSpecsPath = '/settings_spec.json';

// ignore: mindmine_lints/avoid_comments, a workaround
// The server sends the agents at each connection only: the provider stays
// alive so that it does not miss them.
@Riverpod(keepAlive: true)
Stream<IList<Agent>> agents(Ref ref) {
  final service = ref.watch(mindServerServiceProvider);

  return StreamGroup.merge([
    service.events('agents-status').map(adaptAgents),
    _disconnections(service).map((_) => const IList.empty()),
  ]);
}

Stream<void> _disconnections(MindServerService service) =>
    service.connectionChanges.where((isConnected) => !isConnected);

@Riverpod(keepAlive: true)
Stream<IMap<String, AgentState>> agentStates(Ref ref) {
  final service = ref.watch(mindServerServiceProvider);
  ref.listen(mindServerConnectionProvider, (_, connection$) {
    if (connection$.value ?? false) service.emit('listen-to-agents');
  }, fireImmediately: true);

  return StreamGroup.merge([
    service.events('state-update').map(adaptAgentStates),
    _disconnections(service).map((_) => const IMap.empty()),
  ]);
}

@riverpod
AgentState? agentState(Ref ref, String agentName) {
  return ref.watch(
    agentStatesProvider.select((states$) => states$.value?[agentName]),
  );
}

@Riverpod(keepAlive: true)
class LastMessages extends _$LastMessages {
  @override
  IMap<String, String> build() {
    final subscription = ref
        .watch(mindServerServiceProvider)
        .events('bot-output')
        .listen(_addMessage);
    ref.onDispose(subscription.cancel);

    return const IMap.empty();
  }

  void _addMessage(Object? event) {
    if (event case [final String agentName, final String message]) {
      state = state.add(agentName, message);
    }
  }
}

@riverpod
Future<IList<SettingSpec>> settingSpecs(Ref ref) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptSettingSpecs(await service.readText(_settingSpecsPath));
}

@riverpod
Future<String> defaultPersona(Ref ref) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptDefaultPersona(await service.readText(_settingSpecsPath));
}

@riverpod
Future<IList<GameWorld>> gameWorlds(Ref ref) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptGameWorlds(
    await service.request('list-worlds', const IList.empty()),
  );
}

@riverpod
Future<AgentSettings> agentSettings(Ref ref, String agentName) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptAgentSettings(
    await service.request('get-settings', [agentName].lock),
  );
}

@riverpod
BrowserOpener browserOpener(Ref _) => openInBrowser;

@riverpod
ImageProvider itemIcon(
  Ref ref, {
  required String agentName,
  required String itemName,
}) {
  final iconUri = ref
      .watch(mindServerServiceProvider)
      .resolve('/assets/item/$agentName/$itemName.png');

  return NetworkImage('$iconUri');
}
