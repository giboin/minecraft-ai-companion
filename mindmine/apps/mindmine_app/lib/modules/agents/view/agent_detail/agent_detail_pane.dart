import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_detail.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_message_bar.dart';
import 'package:mindmine/modules/agents/view/join_world/join_world_button.dart';
import 'package:mindmine/shared/view/title_bar_inset.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentDetailPane extends StatelessWidget {
  const AgentDetailPane({
    required this.agent,
    required this.leading,
    required this.onAgentRenamed,
    required this.agentPatterns,
    super.key,
  });

  final Agent? agent;
  final Widget? leading;
  final ValueChanged<String> onAgentRenamed;
  final Widget Function(String agentName) agentPatterns;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final agent = this.agent;
    final leading = this.leading;
    final horizontalPadding = EdgeInsets.symmetric(
      horizontal: theme.spacing.s6,
    );

    return TitleBarInset(
      child: Column(
        crossAxisAlignment: .stretch,
        children: [
          Expanded(
            child: Padding(
              padding: horizontalPadding.copyWith(
                top: theme.spacing.s4,
                bottom: theme.spacing.s4,
              ),
              child: Column(
                crossAxisAlignment: .stretch,
                spacing: theme.spacing.s4,
                children: [
                  ?leading,
                  Expanded(
                    child: agent == null
                        ? SingleChildScrollView(
                            child: Padding(
                              padding: theme.edgeInsets.p8,
                              child: Column(
                                spacing: theme.spacing.s3,
                                children: [
                                  Text(
                                    l10n.agentsEmpty,
                                    textAlign: .center,
                                    style: theme.textStyles.title(),
                                  ),
                                  Text(
                                    l10n.agentsEmptyHint,
                                    textAlign: .center,
                                    style: theme.textStyles.body(
                                      color: theme.colors.mutedForeground,
                                    ),
                                  ),
                                  const JoinWorldButton(isProminent: true),
                                ],
                              ),
                            ),
                          )
                        : AgentDetail(
                            key: ValueKey(agent.name),
                            agent: agent,
                            onRenamed: onAgentRenamed,
                            agentPatterns: agentPatterns,
                          ),
                  ),
                ],
              ),
            ),
          ),
          if (agent != null)
            Padding(
              padding: horizontalPadding.copyWith(bottom: theme.spacing.s4),
              child: AgentMessageBar(key: ValueKey(agent.name), agent: agent),
            ),
        ],
      ),
    );
  }
}
