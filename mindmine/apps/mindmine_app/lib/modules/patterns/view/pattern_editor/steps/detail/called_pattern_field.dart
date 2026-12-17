import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/called_patterns.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/option_field.dart';

const _noPattern = '';

class CalledPatternField extends ConsumerWidget {
  const CalledPatternField({
    required this.value,
    required this.caller,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final String? value;
  final String caller;
  final String? agentName;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final names = callablePatterns(
      ref.watch(patternsProvider).value ?? const .empty(),
      agentName: agentName,
      caller: caller,
    );

    return OptionField(
      label: l10n.stepPickPattern,
      value: value ?? _noPattern,
      options: names,
      onChanged: onChanged,
    );
  }
}
