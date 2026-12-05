import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_message_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _bubbleMaximumLines = 3;
const _bubbleAlpha = 0.1;
const _bubbleRadius = Radius.circular(16);
const _bubbleTailRadius = Radius.circular(6);

class AgentMessageBar extends ConsumerWidget {
  const AgentMessageBar({required this.agent, super.key});

  final Agent agent;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final lastMessage = ref.watch(
      lastMessagesProvider.select((messages) => messages[agent.name]),
    );

    return Column(
      mainAxisSize: .min,
      crossAxisAlignment: .stretch,
      children: [
        if (lastMessage != null) ...[
          Wrap(
            crossAxisAlignment: .center,
            spacing: theme.spacing.s2_5,
            runSpacing: theme.spacing.s1,
            children: [
              Text(
                l10n.lastMessageLabel,
                style: theme.textStyles.caption(
                  color: theme.colors.mutedForeground,
                ),
              ),
              DecoratedBox(
                decoration: BoxDecoration(
                  color: theme.colors.foreground.withValues(
                    alpha: _bubbleAlpha,
                  ),
                  borderRadius: const .only(
                    topLeft: _bubbleTailRadius,
                    topRight: _bubbleRadius,
                    bottomLeft: _bubbleRadius,
                    bottomRight: _bubbleRadius,
                  ),
                ),
                child: Padding(
                  padding: .symmetric(
                    horizontal: theme.spacing.s3_5,
                    vertical: theme.spacing.s2,
                  ),
                  child: Text(
                    lastMessage,
                    maxLines: _bubbleMaximumLines,
                    overflow: .ellipsis,
                    style: theme.textStyles.body(),
                  ),
                ),
              ),
            ],
          ),
          const AppGap.g2_5(),
        ],
        AgentMessageField(agent: agent),
      ],
    );
  }
}
