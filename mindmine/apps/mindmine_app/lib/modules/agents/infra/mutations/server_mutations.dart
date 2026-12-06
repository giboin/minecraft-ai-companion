import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_reply_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/game_world_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/profile_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

enum ServerCommand {
  disconnectAllAgents('stop-all-agents'),
  shutdown('shutdown');

  const ServerCommand(this.event);

  final String event;
}

final serverCommandMutation = Mutation<void>();
final createAgentMutation = Mutation<AgentReply>();
final joinWorldMutation = Mutation<AgentReply>();
final renameAgentMutation = Mutation<AgentReply>();

Future<void> runServerCommand(MutationTarget target, ServerCommand command) {
  return serverCommandMutation.run(target, (tsx) async {
    tsx.get(mindServerServiceProvider).emit(command.event);
  });
}

// ignore: mindmine_lints/avoid_comments, a workaround
// A server that stops before its answer gives no reply: the view shows a
// refusal all the same.
Future<AgentReply> _requestReply(
  MutationTransaction tsx,
  String event,
  IList<Object> arguments,
) async {
  final service = tsx.get(mindServerServiceProvider);
  if (!service.isConnected) return const .refused(refusalReason: null);
  try {
    return adaptAgentReply(await service.request(event, arguments));
  } on TimeoutException {
    return const .refused(refusalReason: null);
  }
}

Future<AgentReply> runCreateAgent(
  MutationTarget target, {
  required Map<String, dynamic> settings,
  required String name,
  required String persona,
}) {
  return createAgentMutation.run(
    target,
    (tsx) => _requestReply(
      tsx,
      'create-agent',
      [
        {
          ...settings,
          profileSettingKey: buildNewProfile(name: name, persona: persona),
        },
      ].lock,
    ),
  );
}

Future<AgentReply> runRenameAgent(
  MutationTarget target, {
  required String agentName,
  required String newName,
}) {
  return renameAgentMutation.run(
    target,
    (tsx) => _requestReply(tsx, 'rename-agent', [agentName, newName].lock),
  );
}

Future<AgentReply> runJoinWorld(
  MutationTarget target, {
  required String host,
  required int port,
}) {
  return joinWorldMutation.run(
    target,
    (tsx) => _requestReply(
      tsx,
      'join-world',
      [
        {worldHostKey: host, worldPortKey: port},
      ].lock,
    ),
  );
}
