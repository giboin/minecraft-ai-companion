import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _personaMinimumLines = 2;
const _personaMaximumLines = 5;
const _helpMaximumLines = 3;

class ProfileFields extends StatelessWidget {
  const ProfileFields({
    required this.nameController,
    required this.nameError,
    required this.personaController,
    super.key,
  });

  final TextEditingController? nameController;
  final String? nameError;
  final TextEditingController personaController;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final nameController = this.nameController;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        if (nameController != null)
          TextField(
            controller: nameController,
            autofocus: true,
            decoration: InputDecoration(
              labelText: l10n.profileName,
              helperText: l10n.profileNameHint,
              helperMaxLines: _helpMaximumLines,
              errorText: nameError,
              errorMaxLines: _helpMaximumLines,
            ),
          ),
        TextField(
          controller: personaController,
          minLines: _personaMinimumLines,
          maxLines: _personaMaximumLines,
          decoration: InputDecoration(
            labelText: l10n.persona,
            hintText: l10n.personaExample,
            helperText: l10n.personaHint,
            helperMaxLines: _helpMaximumLines,
            alignLabelWithHint: true,
          ),
        ),
      ],
    );
  }
}
