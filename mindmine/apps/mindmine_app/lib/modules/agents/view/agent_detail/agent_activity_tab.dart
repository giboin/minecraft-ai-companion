import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_activity_panel.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_name_used_in_game_panel.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_stats.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/agent_inventory_panel.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _twoColumnsMinimumWidth = 720.0;
const _statsFlex = 10;
const _inventoryFlex = 13;

class AgentActivityTab extends ConsumerWidget {
  const AgentActivityTab({
    required this.agent,
    required this.onRename,
    super.key,
  });

  final Agent agent;
  final VoidCallback onRename;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final state = ref.watch(agentStateProvider(agent.name));
    final inventory = state?.inventory;
    final stats = AgentStats(state: state);
    final inventoryPanel = inventory == null
        ? null
        : AgentInventoryPanel(agentName: agent.name, inventory: inventory);

    final twoColumnsMinimumWidth = MediaQuery.textScalerOf(context)
        .scale(_twoColumnsMinimumWidth);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        if (agent.isNameUsedInGame)
          AgentNameUsedInGamePanel(agentName: agent.name, onRename: onRename)
        else
          AgentActivityPanel(agent: agent, activity: state?.activity),
        LayoutBuilder(
          builder: (_, constraints) =>
              constraints.maxWidth >= twoColumnsMinimumWidth
              ? Row(
                  crossAxisAlignment: .start,
                  spacing: theme.spacing.s4,
                  children: [
                    Expanded(flex: _statsFlex, child: stats),
                    if (inventoryPanel != null)
                      Expanded(flex: _inventoryFlex, child: inventoryPanel),
                  ],
                )
              : Column(
                  crossAxisAlignment: .stretch,
                  spacing: theme.spacing.s4,
                  children: [stats, ?inventoryPanel],
                ),
        ),
      ],
    );
  }
}
