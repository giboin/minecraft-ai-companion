import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/view/agents_menu.dart';
import 'package:mindmine/modules/agents/view/agents_sidebar/agent_list_tile.dart';
import 'package:mindmine/modules/agents/view/agents_sidebar/sidebar_tile_label.dart';
import 'package:mindmine/modules/agents/view/join_world_dialog.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';
import 'package:mindmine/modules/agents/view/server_status_badge.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/modules/cheatcodes/view/double_tap_open_cheatcodes.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _logoSize = 34.0;

class AgentsSidebar extends ConsumerWidget {
  const AgentsSidebar({
    required this.agents,
    required this.selectedAgentName,
    required this.onAgentSelected,
    required this.modelStatus,
    super.key,
  });

  final IList<Agent> agents;
  final String? selectedAgentName;
  final ValueChanged<String> onAgentSelected;
  final Widget modelStatus;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isOnline = ref.watch(mindServerConnectionProvider).value ?? false;

    return Column(
      crossAxisAlignment: .stretch,
      children: [
        Padding(
          padding: .symmetric(horizontal: theme.spacing.s1_5),
          child: Row(
            spacing: theme.spacing.s2_5,
            children: [
              const AppLogo(size: _logoSize),
              // ignore: mindmine_lints/avoid_comments, a workaround
              // A double tap detector delays each tap under it: it covers
              // the title only.
              Flexible(
                child: DoubleTapOpenCheatcodes(
                  child: Text(l10n.homeTitle, style: theme.textStyles.label()),
                ),
              ),
            ],
          ),
        ),
        const AppGap.g5(),
        Padding(
          padding: .symmetric(horizontal: theme.spacing.s2_5),
          child: Text(
            l10n.agentsTitle,
            style: theme.textStyles.caption(
              color: theme.colors.mutedForeground,
            ),
          ),
        ),
        const AppGap.g1_5(),
        for (final agent in agents)
          AgentListTile(
            key: ValueKey(agent.name),
            agent: agent,
            isSelected: agent.name == selectedAgentName,
            onSelected: () => onAgentSelected(agent.name),
          ),
        RouteOpener(
          openRoute: (context) => showDialog<void>(
            context: context,
            builder: (_) => const CreateAgentDialog(),
          ),
          builder: (_, open) => AppTap(
            onTap: isOnline ? open : null,
            child: SidebarTileLabel(
              icon: Icons.add,
              label: l10n.newAgent,
              color: isOnline
                  ? theme.colors.primary
                  : theme.colors.mutedForeground,
            ),
          ),
        ),
        const AppGap.g5(),
        const Spacer(),
        RouteOpener(
          openRoute: (context) => showDialog<void>(
            context: context,
            builder: (_) => const JoinWorldDialog(),
          ),
          builder: (_, open) => OutlinedButton(
            onPressed: isOnline ? open : null,
            child: Text(l10n.joinWorld),
          ),
        ),
        const AppGap.g3(),
        Padding(
          padding: .symmetric(horizontal: theme.spacing.s2),
          child: Column(
            crossAxisAlignment: .stretch,
            spacing: theme.spacing.s1_5,
            children: [const ServerStatusBadge(), modelStatus],
          ),
        ),
        const AppGap.g1(),
        const AgentsMenu(),
      ],
    );
  }
}
