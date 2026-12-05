import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/profile_pick.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/infra/mutations/pick_profile.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/provider_container.dart';

Future<ProfilePick?> _pickProfile(ProfileFileReader readFile) {
  return runPickProfile(
    buildContainerOf(
      FakeMindServerService(),
      overrides: [profileFileReaderProvider.overrideWithValue(readFile)],
    ),
  );
}

void main() {
  group('runPickProfile', () {
    test('gives the profile of the file with its name', () async {
      expect(
        await _pickProfile(() async => '{"name": "andy", "model": "local"}'),
        equals(
          const PickedProfile(
            name: 'andy',
            json: {'name': 'andy', 'model': 'local'},
          ),
        ),
      );
    });

    test('refuses a file that is not a JSON object', () async {
      expect(await _pickProfile(() async => '["andy"]'), isA<InvalidProfile>());
      expect(await _pickProfile(() async => 'andy'), isA<InvalidProfile>());
    });

    test('refuses a file that it cannot read', () async {
      expect(
        await _pickProfile(() => throw const FileSystemException('binary')),
        isA<InvalidProfile>(),
      );
    });

    test('gives nothing when the player selects no file', () async {
      expect(await _pickProfile(() async => null), isNull);
    });
  });
}
