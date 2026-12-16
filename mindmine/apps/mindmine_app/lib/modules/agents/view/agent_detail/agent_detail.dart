import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_activity_tab.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_detail_header.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_name_editor.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentDetail extends StatefulWidget {
  const AgentDetail({
    required this.agent,
    required this.onRenamed,
    required this.agentPatterns,
    super.key,
  });

  final Agent agent;
  final ValueChanged<String> onRenamed;
  final Widget Function(String agentName) agentPatterns;

  @override
  State<AgentDetail> createState() => _AgentDetailState();
}

class _AgentDetailState extends State<AgentDetail> {
  final _renameRequests = RenameRequests();
  bool _isPatternsTab = false;

  @override
  void dispose() {
    _renameRequests.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    // ignore: mindmine_lints/avoid_comments, a workaround
    // The header scrolls away above a tab that scrolls by itself: with a
    // large text, a fixed header leaves no room for the tab.
    return NestedScrollView(
      headerSliverBuilder: (_, _) => [
        SliverToBoxAdapter(
          child: Padding(
            padding: .only(bottom: theme.spacing.s4),
            child: Column(
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s4,
              children: [
                AgentDetailHeader(
                  agent: widget.agent,
                  onRenamed: widget.onRenamed,
                  renameRequests: _renameRequests,
                ),
                Align(
                  alignment: .centerLeft,
                  child: SegmentedButton<bool>(
                    segments: [
                      ButtonSegment(
                        value: false,
                        label: Text(l10n.agentTabActivity),
                      ),
                      ButtonSegment(
                        value: true,
                        label: Text(l10n.agentTabPatterns),
                      ),
                    ],
                    selected: {_isPatternsTab},
                    showSelectedIcon: false,
                    onSelectionChanged: (selection) => setState(
                      () => _isPatternsTab = selection.firstOrNull ?? false,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
      body: _isPatternsTab
          ? widget.agentPatterns(widget.agent.name)
          : SingleChildScrollView(
              child: AgentActivityTab(
                agent: widget.agent,
                onRename: _renameRequests.request,
              ),
            ),
    );
  }
}
