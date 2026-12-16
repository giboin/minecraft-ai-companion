import 'dart:math' as math;

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_detail_pane.dart';
import 'package:mindmine/modules/agents/view/agents_sidebar/agents_drawer_bar.dart';
import 'package:mindmine/modules/agents/view/agents_sidebar/agents_sidebar.dart';
import 'package:mindmine/shared/view/title_bar_inset.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _sidebarWidth = 244.0;
const _detailMinimumWidth = 480.0;
const _drawerMaximumWidthFactor = 0.85;

typedef PatternsPaneBuilder = Widget Function(
  IList<String> agentNames,
  Widget? leading,
);
typedef AgentPatternsBuilder = Widget Function(
  String agentName,
  IList<String> agentNames,
);

class AgentsScreen extends ConsumerStatefulWidget {
  const AgentsScreen({
    required this.modelStatus,
    required this.patternsPane,
    required this.agentPatterns,
    super.key,
  });

  final Widget modelStatus;
  final PatternsPaneBuilder patternsPane;
  final AgentPatternsBuilder agentPatterns;

  @override
  ConsumerState<AgentsScreen> createState() => _AgentsScreenState();
}

class _AgentsScreenState extends ConsumerState<AgentsScreen> {
  String? _selectedAgentName;
  bool _isPatternsOpen = false;

  void _selectAgent(String agentName) => setState(() {
    _selectedAgentName = agentName;
    _isPatternsOpen = false;
  });

  void _openPatterns() => setState(() => _isPatternsOpen = true);

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final agents$ = ref.watch(agentsProvider);
    final agents = agents$.value ?? const IList<Agent>.empty();
    final selectedAgent =
        agents.firstWhereOrNull((agent) => agent.name == _selectedAgentName) ??
        agents.firstOrNull;
    final sidebarWidth = MediaQuery.textScalerOf(context).scale(_sidebarWidth);

    return LayoutBuilder(
      builder: (_, constraints) {
        final isWide =
            constraints.maxWidth >= sidebarWidth + _detailMinimumWidth;
        final leading = isWide ? null : const AgentsDrawerBar();
        final agentNames = agents.map((agent) => agent.name).toIList();
        final detailPane = _isPatternsOpen
            ? widget.patternsPane(agentNames, leading)
            : AgentDetailPane(
                agent: selectedAgent,
                leading: leading,
                onAgentRenamed: _selectAgent,
                agentPatterns: (agentName) =>
                    widget.agentPatterns(agentName, agentNames),
              );
        final sidebarPanel = _SidebarPanel(
          child: AgentsSidebar(
            agents: agents,
            selectedAgentName: _isPatternsOpen ? null : selectedAgent?.name,
            onAgentSelected: _selectAgent,
            isPatternsOpen: _isPatternsOpen,
            onPatternsOpened: _openPatterns,
            modelStatus: widget.modelStatus,
          ),
        );

        return Scaffold(
          drawer: isWide
              ? null
              : Drawer(
                  width: math.min(
                    sidebarWidth,
                    constraints.maxWidth * _drawerMaximumWidthFactor,
                  ),
                  backgroundColor: theme.colors.background,
                  shape: const RoundedRectangleBorder(),
                  child: sidebarPanel,
                ),
          body: AppBackdrop(
            child: isWide
                ? Row(
                    crossAxisAlignment: .stretch,
                    children: [
                      SizedBox(width: sidebarWidth, child: sidebarPanel),
                      Expanded(child: detailPane),
                    ],
                  )
                : detailPane,
          ),
        );
      },
    );
  }
}

class _SidebarPanel extends StatelessWidget {
  const _SidebarPanel({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return DecoratedBox(
      decoration: theme.surfaces.sidebar,
      child: TitleBarInset(
        child: CustomScrollView(
          slivers: [
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(padding: theme.edgeInsets.p3, child: child),
            ),
          ],
        ),
      ),
    );
  }
}
