import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/agents/domain/models/agent_creation.dart';
import 'package:mindmine/modules/agents/domain/models/game_world.dart';
import 'package:mindmine/modules/agents/domain/models/profile_pick.dart';
import 'package:mindmine/modules/agents/infra/adapters/game_world_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

enum ServerCommand {
  disconnectAllAgents('stop-all-agents'),
  shutdown('shutdown');

  const ServerCommand(this.event);

  final String event;
}

final serverCommandMutation = Mutation<void>();
final createAgentMutation = Mutation<AgentCreation>();
final joinWorldMutation = Mutation<AgentCreation>();

Future<void> runServerCommand(MutationTarget target, ServerCommand command) {
  return serverCommandMutation.run(target, (tsx) async {
    tsx.get(mindServerServiceProvider).emit(command.event);
  });
}

// ignore: mindmine_lints/avoid_comments, a workaround
// A server that stops before its answer gives no refusal: the view shows
// one all the same.
Future<AgentCreation> _requestAgent(
  MutationTransaction tsx,
  String event,
  Map<String, dynamic> settings,
) async {
  final service = tsx.get(mindServerServiceProvider);
  if (!service.isConnected) return const .refused(refusalReason: null);
  try {
    final response = await service.request(event, [settings].lock);

    return switch (response) {
      {'success': true} => const .created(),
      {'error': final String error} => .refused(refusalReason: error),
      _ => const .refused(refusalReason: null),
    };
  } on TimeoutException {
    return const .refused(refusalReason: null);
  }
}

Future<AgentCreation> runCreateAgent(
  MutationTarget target, {
  required Map<String, dynamic> settings,
  required PickedProfile? profile,
}) {
  return createAgentMutation.run(
    target,
    (tsx) => _requestAgent(tsx, 'create-agent', {
      ...settings,
      profileSettingKey: ?profile?.json,
    }),
  );
}

Future<AgentCreation> runJoinWorld(MutationTarget target, GameWorld world) {
  return joinWorldMutation.run(
    target,
    (tsx) => _requestAgent(tsx, 'join-world', {
      worldHostKey: world.host,
      worldPortKey: world.port,
    }),
  );
}
