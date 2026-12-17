import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_links.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/parameter_link_button.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class LinkableField extends StatelessWidget {
  const LinkableField({
    required this.label,
    required this.linked,
    required this.links,
    required this.onLinked,
    required this.onUnlinked,
    required this.input,
    super.key,
  });

  final String label;
  final String? linked;
  final IList<String>? links;
  final ValueChanged<String> onLinked;
  final VoidCallback onUnlinked;
  final Widget input;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final linked = this.linked;
    final links = this.links;

    return Row(
      spacing: theme.spacing.s2,
      children: [
        Expanded(
          child: linked == null
              ? input
              : _LinkedValue(
                  label: label,
                  parameter: linked,
                  onUnlinked: onUnlinked,
                ),
        ),
        if (links != null && linked == null)
          ParameterLinkButton(
            field: label,
            parameters: links,
            onLinked: onLinked,
          ),
      ],
    );
  }
}

class _LinkedValue extends StatelessWidget {
  const _LinkedValue({
    required this.label,
    required this.parameter,
    required this.onUnlinked,
  });

  final String label;
  final String parameter;
  final VoidCallback onUnlinked;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return InputDecorator(
      decoration: InputDecoration(
        labelText: label,
        prefixIcon: Icon(Icons.link, color: theme.colors.success),
        suffixIcon: IconButton(
          tooltip: l10n.stepUnlink(label),
          onPressed: onUnlinked,
          icon: const Icon(Icons.link_off),
        ),
      ),
      child: Text(
        parameterLink(parameter),
        style: theme.textStyles.data(color: theme.colors.success),
      ),
    );
  }
}
