import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _dialogSizeFactor = 0.8;

class SettingsDialogFrame extends StatelessWidget {
  const SettingsDialogFrame({
    required this.title,
    required this.body,
    required this.hint,
    required this.actions,
    super.key,
  });

  final String title;
  final Widget body;
  final String hint;
  final IList<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return FractionallySizedBox(
      widthFactor: _dialogSizeFactor,
      heightFactor: _dialogSizeFactor,
      child: Dialog(
        insetPadding: .zero,
        child: Padding(
          padding: theme.edgeInsets.p4,
          child: Column(
            crossAxisAlignment: .stretch,
            children: [
              Row(
                children: [
                  Expanded(child: Text(title, style: theme.textStyles.title())),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    tooltip: l10n.close,
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              const AppGap.g3(),
              Expanded(child: body),
              const AppGap.g3(),
              Wrap(
                alignment: .spaceBetween,
                crossAxisAlignment: .center,
                spacing: theme.spacing.s3,
                runSpacing: theme.spacing.s2,
                children: [
                  Text(
                    hint,
                    style: theme.textStyles.hint(
                      color: theme.colors.mutedForeground,
                    ),
                  ),
                  Wrap(
                    spacing: theme.spacing.s2,
                    runSpacing: theme.spacing.s2,
                    children: actions.unlockView,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
