import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _cellWidth = 200.0;
const _cellRadius = 4.0;
const _noValue = '-';

String? _outOf(int? value, int? maximum) => switch ((value, maximum)) {
  (null, _) => null,
  (final value?, null) => '$value',
  (final value?, final maximum?) => '$value/$maximum',
};

class AgentStats extends StatelessWidget {
  const AgentStats({required this.state, super.key});

  final AgentState? state;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final state = this.state;
    final activity = state?.activity;
    final position = state?.position;
    final inventory = state?.inventory;

    return Wrap(
      spacing: theme.spacing.s2,
      runSpacing: theme.spacing.s2,
      children: [
        _StatCell(
          label: l10n.statActivity,
          value: activity?.label,
          valueColor: switch (activity?.kind) {
            .acting => theme.colors.success,
            .idle => theme.colors.mutedForeground,
            .other || null => theme.colors.foreground,
          },
        ),
        _StatCell(label: l10n.statGameMode, value: state?.gameMode),
        _StatCell(
          label: l10n.statHealth,
          value: _outOf(state?.health, state?.maxHealth),
        ),
        _StatCell(
          label: l10n.statHunger,
          value: _outOf(state?.hunger, state?.maxHunger),
        ),
        _StatCell(
          label: l10n.statPosition,
          value: position == null
              ? null
              : 'x ${position.xCoordinate}, '
                    'y ${position.yCoordinate}, '
                    'z ${position.zCoordinate}',
        ),
        _StatCell(label: l10n.statBiome, value: state?.biome),
        _StatCell(
          label: l10n.statInventorySlots,
          value: inventory == null
              ? null
              : '${inventory.usedSlots}/${inventory.totalSlots}',
        ),
        _StatCell(
          label: l10n.equipmentMainHand,
          value: inventory?.equipment.mainHand,
        ),
      ],
    );
  }
}

class _StatCell extends StatelessWidget {
  const _StatCell({required this.label, required this.value, this.valueColor});

  final String label;
  final String? value;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Container(
      width: MediaQuery.textScalerOf(context).scale(_cellWidth),
      padding: theme.edgeInsets.p2,
      decoration: BoxDecoration(
        color: theme.colors.background,
        borderRadius: const .all(.circular(_cellRadius)),
      ),
      child: Column(
        crossAxisAlignment: .start,
        children: [
          Text(
            label,
            style: theme.textStyles.caption(
              color: theme.colors.mutedForeground,
            ),
          ),
          const AppGap.g1(),
          Text(
            value ?? _noValue,
            maxLines: 1,
            overflow: .ellipsis,
            style: theme.textStyles.body(
              color: valueColor ?? theme.colors.foreground,
            ),
          ),
        ],
      ),
    );
  }
}
