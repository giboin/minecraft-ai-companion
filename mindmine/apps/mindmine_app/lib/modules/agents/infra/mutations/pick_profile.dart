import 'dart:io';

import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/agents/domain/models/profile_pick.dart';
import 'package:mindmine/modules/agents/infra/adapters/profile_adapter.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';

final pickProfileMutation = Mutation<ProfilePick?>();

Future<ProfilePick?> runPickProfile(MutationTarget target) {
  return pickProfileMutation.run(target, (tsx) async {
    try {
      final text = await tsx.get(profileFileReaderProvider)();

      return text == null ? null : adaptProfilePick(text);
    } on FileSystemException {
      return const InvalidProfile();
    }
  });
}
