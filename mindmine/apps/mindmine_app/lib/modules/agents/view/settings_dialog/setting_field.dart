import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/setting_control.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _twoColumnsMinimumWidth = 520.0;
const _controlWidth = 220.0;
const _badgeAlpha = 0.22;

class SettingField extends StatelessWidget {
  const SettingField({
    required this.spec,
    required this.input,
    required this.isChanged,
    required this.onChanged,
    super.key,
  });

  final SettingSpec spec;
  final SettingInput input;
  final bool isChanged;
  final ValueChanged<SettingInput> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final label = _SettingLabel(spec: spec, isChanged: isChanged);
    final control = SettingControl(
      spec: spec,
      input: input,
      onChanged: onChanged,
    );
    final textScaler = MediaQuery.textScalerOf(context);
    final controlWidth = textScaler.scale(_controlWidth);
    final twoColumnsMinimumWidth = textScaler.scale(_twoColumnsMinimumWidth);

    return MergeSemantics(
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s3_5,
          vertical: theme.spacing.s2_5,
        ),
        child: LayoutBuilder(
          builder: (_, constraints) =>
              constraints.maxWidth >= twoColumnsMinimumWidth
              ? Row(
                  spacing: theme.spacing.s4,
                  children: [
                    Expanded(child: label),
                    if (spec.type == .boolean)
                      control
                    else
                      SizedBox(width: controlWidth, child: control),
                  ],
                )
              : Column(
                  crossAxisAlignment: .start,
                  spacing: theme.spacing.s2,
                  children: [label, control],
                ),
        ),
      ),
    );
  }
}

class _SettingLabel extends StatelessWidget {
  const _SettingLabel({required this.spec, required this.isChanged});

  final SettingSpec spec;
  final bool isChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Column(
      crossAxisAlignment: .start,
      spacing: theme.spacing.s1,
      children: [
        Wrap(
          crossAxisAlignment: .center,
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s1,
          children: [
            Text(spec.label, style: theme.textStyles.bodyStrong()),
            if (isChanged)
              DecoratedBox(
                decoration: ShapeDecoration(
                  color: theme.colors.primary.withValues(alpha: _badgeAlpha),
                  shape: const StadiumBorder(),
                ),
                child: Padding(
                  padding: .symmetric(horizontal: theme.spacing.s2),
                  child: Text(
                    l10n.settingChanged,
                    style: theme.textStyles.caption(
                      color: theme.colors.primaryHighlight,
                    ),
                  ),
                ),
              ),
          ],
        ),
        if (spec.description.isNotEmpty)
          Text(
            spec.description,
            style: theme.textStyles.hint(color: theme.colors.mutedForeground),
          ),
      ],
    );
  }
}
