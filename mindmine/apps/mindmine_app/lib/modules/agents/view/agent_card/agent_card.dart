import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/agent_card/agent_card_header.dart';
import 'package:mindmine/modules/agents/view/agent_card/agent_controls.dart';
import 'package:mindmine/modules/agents/view/agent_card/agent_inventory_panel.dart';
import 'package:mindmine/modules/agents/view/agent_card/agent_stats.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _cardRadius = 8.0;
const _noMessage = '';

class AgentCard extends ConsumerStatefulWidget {
  const AgentCard({required this.agent, super.key});

  final Agent agent;

  @override
  ConsumerState<AgentCard> createState() => _AgentCardState();
}

class _AgentCardState extends ConsumerState<AgentCard> {
  bool _isInventoryOpen = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final agent = widget.agent;
    final state = ref.watch(agentStateProvider(agent.name));
    final inventory = state?.inventory;
    final lastMessage = ref.watch(
      lastMessagesProvider.select((messages) => messages[agent.name]),
    );

    return DecoratedBox(
      decoration: BoxDecoration(
        color: theme.colors.muted,
        borderRadius: const .all(.circular(_cardRadius)),
      ),
      child: Padding(
        padding: theme.edgeInsets.p3,
        child: Column(
          crossAxisAlignment: .stretch,
          children: [
            AgentCardHeader(
              agent: agent,
              onInventoryToggled: () =>
                  setState(() => _isInventoryOpen = !_isInventoryOpen),
            ),
            const AppGap.g2(),
            AgentStats(state: state),
            if (_isInventoryOpen && inventory != null) ...[
              const AppGap.g2(),
              AgentInventoryPanel(agentName: agent.name, inventory: inventory),
            ],
            const AppGap.g2(),
            Text(
              l10n.lastMessage(lastMessage ?? _noMessage),
              maxLines: 1,
              overflow: .ellipsis,
              style: theme.textStyles.hint(color: theme.colors.mutedForeground),
            ),
            const AppGap.g2(),
            AgentControls(agent: agent),
          ],
        ),
      ),
    );
  }
}
