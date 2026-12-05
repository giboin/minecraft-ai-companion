import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';

const _pickerMaxWidth = 280.0;

class ModelPicker extends ConsumerWidget {
  const ModelPicker({required this.models, super.key});

  final IList<LocalModel> models;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final selectedModel = ref.watch(selectedModelProvider).value;

    return Semantics(
      label: l10n.modelSelect,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.textScalerOf(context).scale(_pickerMaxWidth),
        ),
        child: DropdownButton<LocalModel>(
          isExpanded: true,
          value: selectedModel,
          hint: Text(l10n.modelSelect),
          onChanged: (model) {
            if (model != null) unawaited(runSelectModel(ref, model));
          },
          items: [
            for (final model in models)
              DropdownMenuItem(
                value: model,
                child: Text(model.name, overflow: .ellipsis),
              ),
          ],
        ),
      ),
    );
  }
}
