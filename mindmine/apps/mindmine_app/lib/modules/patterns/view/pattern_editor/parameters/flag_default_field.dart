import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';

enum _FlagDefault { yes, no, ask }

class FlagDefaultField extends StatelessWidget {
  const FlagDefaultField({
    required this.value,
    required this.onChanged,
    super.key,
  });

  final bool? value;
  final ValueChanged<bool?> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return Semantics(
      container: true,
      label: l10n.parameterDefault,
      child: SegmentedButton<_FlagDefault>(
        showSelectedIcon: false,
        segments: [
          ButtonSegment(value: .yes, label: Text(l10n.flagYes)),
          ButtonSegment(value: .no, label: Text(l10n.flagNo)),
          ButtonSegment(value: .ask, label: Text(l10n.flagAsk)),
        ],
        selected: {
          switch (value) {
            true => .yes,
            false => .no,
            null => .ask,
          },
        },
        onSelectionChanged: (selection) =>
            onChanged(switch (selection.firstOrNull) {
              .yes => true,
              .no => false,
              .ask || null => null,
            }),
      ),
    );
  }
}
