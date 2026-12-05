import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/agent_card/agent_card.dart';
import 'package:mindmine/modules/agents/view/agents_footer.dart';
import 'package:mindmine/modules/agents/view/agents_menu.dart';
import 'package:mindmine/modules/agents/view/server_status_badge.dart';
import 'package:mindmine/modules/cheatcodes/view/double_tap_open_cheatcodes.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentsScreen extends ConsumerWidget {
  const AgentsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final agents$ = ref.watch(agentsProvider);
    final agents = agents$.value ?? const IList<Agent>.empty();

    return Scaffold(
      appBar: AppBar(
        // ignore: mindmine_lints/avoid_comments, a workaround
        // A double tap detector delays each tap under it: it covers the
        // title only, not the menu.
        title: DoubleTapOpenCheatcodes(child: Text(l10n.homeTitle)),
        actions: const [ServerStatusBadge(), AgentsMenu(), AppGap.g4()],
      ),
      body: agents.isEmpty
          ? Center(
              child: Text(
                l10n.agentsEmpty,
                style: theme.textStyles.body(
                  color: theme.colors.mutedForeground,
                ),
              ),
            )
          : ListView.separated(
              padding: theme.edgeInsets.p4,
              itemCount: agents.length,
              separatorBuilder: (_, _) => const AppGap.g3(),
              itemBuilder: (_, index) {
                final agent = agents[index];

                return AgentCard(key: ValueKey(agent.name), agent: agent);
              },
            ),
      bottomNavigationBar: const AgentsFooter(),
    );
  }
}
