import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _dialogMaximumWidth = 720.0;

class SettingsDialogFrame extends StatelessWidget {
  const SettingsDialogFrame({
    required this.title,
    required this.body,
    required this.hint,
    required this.actions,
    this.footnote,
    super.key,
  });

  final String title;
  final Widget body;
  final String hint;
  final IList<Widget> actions;
  final String? footnote;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final footnote = this.footnote;

    return DialogBlur(
      child: Dialog(
        insetPadding: theme.edgeInsets.p5,
        constraints: const BoxConstraints(maxWidth: _dialogMaximumWidth),
        child: Column(
          mainAxisSize: .min,
          crossAxisAlignment: .stretch,
          children: [
            Padding(
              padding: theme.edgeInsets.p5.copyWith(bottom: theme.spacing.s3),
              child: Row(
                crossAxisAlignment: .start,
                spacing: theme.spacing.s3,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: .start,
                      spacing: theme.spacing.s1,
                      children: [
                        Text(title, style: theme.textStyles.title()),
                        if (hint.isNotEmpty)
                          Text(
                            hint,
                            style: theme.textStyles.hint(
                              color: theme.colors.mutedForeground,
                            ),
                          ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    tooltip: l10n.close,
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
            ),
            const Divider(),
            Flexible(
              child: Padding(
                padding: .symmetric(
                  horizontal: theme.spacing.s5,
                  vertical: theme.spacing.s3,
                ),
                child: body,
              ),
            ),
            if (actions.isNotEmpty || footnote != null) ...[
              const Divider(),
              Padding(
                padding: .symmetric(
                  horizontal: theme.spacing.s5,
                  vertical: theme.spacing.s3,
                ),
                child: Wrap(
                  alignment: .spaceBetween,
                  crossAxisAlignment: .center,
                  spacing: theme.spacing.s3,
                  runSpacing: theme.spacing.s2,
                  children: [
                    Semantics(
                      liveRegion: true,
                      child: footnote == null
                          ? const SizedBox.shrink()
                          : Text(
                              footnote,
                              style: theme.textStyles.caption(
                                color: theme.colors.mutedForeground,
                              ),
                            ),
                    ),
                    Wrap(
                      spacing: theme.spacing.s2,
                      runSpacing: theme.spacing.s2,
                      children: actions.unlockView,
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
