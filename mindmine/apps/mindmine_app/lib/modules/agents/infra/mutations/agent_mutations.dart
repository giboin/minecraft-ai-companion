import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_service.dart';

enum AgentCommand {
  connect('start-agent'),
  disconnect('stop-agent'),
  restart('restart-agent'),
  remove('destroy-agent');

  const AgentCommand(this.event);

  final String event;
}

enum AgentOrder {
  stopAction('!stop'),
  stayStill('!stay(-1)');

  const AgentOrder(this.message);

  final String message;
}

final agentCommandMutation = Mutation<void>();
final sendAgentMessageMutation = Mutation<void>();
final applyAgentSettingsMutation = Mutation<void>();

Future<void> runAgentCommand(
  MutationTarget target, {
  required AgentCommand command,
  required String agentName,
}) {
  return agentCommandMutation.run(target, (tsx) async {
    tsx.get(mindServerServiceProvider).emit(command.event, [agentName].lock);
  });
}

Future<void> runAgentOrder(
  MutationTarget target, {
  required AgentOrder order,
  required String agentName,
}) {
  return runSendAgentMessage(
    target,
    agentName: agentName,
    message: order.message,
  );
}

Future<void> runSendAgentMessage(
  MutationTarget target, {
  required String agentName,
  required String message,
}) {
  return sendAgentMessageMutation.run(target, (tsx) async {
    _sendAsAdministrator(
      tsx.get(mindServerServiceProvider),
      agentName: agentName,
      message: message,
    );
  });
}

void _sendAsAdministrator(
  MindServerService service, {
  required String agentName,
  required String message,
}) {
  service.emit(
    'send-message',
    [
      agentName,
      {'from': 'ADMIN', 'message': message},
    ].lock,
  );
}

Future<void> runApplyAgentSettings(
  MutationTarget target, {
  required String agentName,
  required Map<String, dynamic> savedSettings,
  required Map<String, dynamic> settings,
}) {
  return applyAgentSettingsMutation.run(target, (tsx) async {
    tsx
        .get(mindServerServiceProvider)
        .emit(
          'set-agent-settings',
          [
            agentName,
            {
              ...settings,
              profileSettingKey:
                  savedSettings[profileSettingKey] ?? const <String, dynamic>{},
            },
          ].lock,
        );
  });
}
