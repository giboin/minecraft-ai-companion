import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/adapters/feedback_issue_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/profile_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';
import 'package:mindmine/shared/services/browser/browser_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_answer.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_service.dart';

enum AgentCommand {
  connect('start-agent'),
  disconnect('stop-agent'),
  // ignore: mindmine_lints/avoid_comments, a workaround
  // The server does not start again an agent that `restart-agent` stops
  // in the first 10 seconds of its life: `start-agent` always does.
  restart('start-agent'),
  remove('destroy-agent');

  const AgentCommand(this.event);

  final String event;
}

enum AgentOrder {
  stopTasks(IListConst(['!stop'])),
  stayStill(IListConst(['!stop', '!stance stay'])),
  moveFreely(IListConst(['!stance free']));

  const AgentOrder(this.messages);

  final IList<String> messages;
}

final agentCommandMutation = Mutation<void>();
final sendAgentMessageMutation = Mutation<void>();
final applyAgentSettingsMutation = Mutation<void>();
final openFeedbackIssueMutation = Mutation<AgentReply>();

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
  return sendAgentMessageMutation.run(target, (tsx) async {
    final service = tsx.get(mindServerServiceProvider);
    for (final message in order.messages) {
      _sendAsAdministrator(service, agentName: agentName, message: message);
    }
  });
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
  required AgentSettings savedSettings,
  required Map<String, dynamic> settings,
  required String persona,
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
              profileSettingKey: buildChangedProfile(
                savedSettings,
                persona: persona,
              ),
            },
          ].lock,
        );
  });
}

Future<AgentReply> runOpenFeedbackIssue(
  MutationTarget target, {
  required String agentName,
  required String description,
}) {
  return openFeedbackIssueMutation.run(target, (tsx) async {
    final issueUri = adaptFeedbackIssue(
      await requestMindServerAnswer(
        tsx,
        'feedback-issue',
        [agentName, description.trim()].lock,
      ),
    );
    if (issueUri == null) return const .refused(refusalReason: null);
    try {
      final isOpened = await tsx.get(browserOpenerProvider)(issueUri);

      return isOpened ? const .accepted() : const .refused(refusalReason: null);
    } on PlatformException {
      return const .refused(refusalReason: null);
    }
  });
}
