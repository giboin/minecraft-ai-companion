import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/view/agent_vitals/agent_vitals_panel.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noValue = '-';

class AgentStats extends StatelessWidget {
  const AgentStats({required this.state, super.key});

  final AgentState? state;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final state = this.state;
    final position = state?.position;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        AgentVitalsPanel(state: state),
        _StatTile(
          label: l10n.statPosition,
          value: position == null
              ? null
              : 'x ${position.xCoordinate}, '
                    'y ${position.yCoordinate}, '
                    'z ${position.zCoordinate}',
          isData: true,
        ),
        Row(
          crossAxisAlignment: .start,
          spacing: theme.spacing.s3,
          children: [
            Expanded(
              child: _StatTile(
                label: l10n.statBiome,
                value: state?.biome,
                isData: false,
              ),
            ),
            Expanded(
              child: _StatTile(
                label: l10n.statGameMode,
                value: state?.gameMode,
                isData: false,
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _StatTile extends StatelessWidget {
  const _StatTile({
    required this.label,
    required this.value,
    required this.isData,
  });

  final String label;
  final String? value;
  final bool isData;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return GlassPanel(
      padding: theme.edgeInsets.p3_5,
      child: Column(
        crossAxisAlignment: .start,
        children: [
          Text(
            label,
            style: theme.textStyles.caption(
              color: theme.colors.mutedForeground,
            ),
          ),
          const AppGap.g1_5(),
          Text(
            value ?? _noValue,
            maxLines: 2,
            overflow: .ellipsis,
            style: isData
                ? theme.textStyles.label().copyWith(
                    fontFeatures: const [.tabularFigures()],
                  )
                : theme.textStyles.label(),
          ),
        ],
      ),
    );
  }
}
