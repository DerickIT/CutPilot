func TestParseSnapshotRejectsNullRequiredFields(t *testing.T) {
	data, err := MarshalSnapshot(snapshotFixture(false))
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		old  string
		new  string
	}{
		{name: "schema version", old: `"schema_version":1`, new: `"schema_version":null`},
		{name: "assets collection", old: `"assets":{`, new: `"assets":null`},
		{name: "clips collection", old: `"clips":[`, new: `"clips":null`},
		{name: "words collection", old: `"words":[`, new: `"words":null`},
		{name: "overlays collection", old: `"overlays":[`, new: `"overlays":null`},
		{name: "asset id", old: `"id":"a"`, new: `"id":null`},
		{name: "clip source", old: `"source":{"start_us":100`, new: `"source":null`},
		{name: "word text", old: `"text":"one"`, new: `"text":null`},
		{name: "overlay anchor", old: `"anchor":{"word_id"`, new: `"anchor":null`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			input := bytes.Replace(data, []byte(tc.old), []byte(tc.new), 1)
			if bytes.Equal(input, data) {
				t.Fatalf("test input did not replace %q", tc.old)
			}
			if _, err := ParseSnapshot(input); err == nil {
				t.Fatalf("accepted null required field %s", tc.name)
			}
		})
	}
}

func TestParseSnapshotRejectsCaseVariantProperty(t *testing.T) {
	data, err := MarshalSnapshot(snapshotFixture(false))
	if err != nil {
		t.Fatal(err)
	}
	data = append(append([]byte(nil), bytes.TrimSuffix(data, []byte("}"))...), []byte(`,"Assets":{}}`)...)
	if _, err := ParseSnapshot(data); err == nil {
		t.Fatal("accepted case-variant property name")
	}
}

func TestParseSnapshotRejectsMismatchedAssetMapKey(t *testing.T) {
	data := []byte(`{"schema_version":1,"assets":{"map-key":{"id":"asset-id","role":"video","duration_us":1000}},"clips":[],"words":[],"overlays":[]}`)
	err, ok := func() (error, bool) {
		err := error(nil)
		_, err = ParseSnapshot(data)
		validationErr, ok := err.(*ValidationError)
		return err, ok && validationErr.Code == "asset_id"
	}()
	if err == nil || !ok {
		t.Fatalf("mismatched asset key was not rejected with asset_id validation: %v", err)
	}
}
