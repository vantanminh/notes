import type { EditorBridge } from '@10play/tentap-editor';
import { useBridgeState } from '@10play/tentap-editor';
import type { SFSymbol } from 'expo-symbols';
import { ScrollView, StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/ui';
import { useTheme } from '@/lib/theme';

type Item = { icon: SFSymbol; onPress: () => void; active?: boolean; key: string };

export function FormatBar({ editor, onImage, onFile, onDone }: { editor: EditorBridge; onImage: () => void; onFile: () => void; onDone?: () => void }) {
  const t = useTheme();
  const st = useBridgeState(editor);

  const cycleHeading = () => {
    if (st.headingLevel === 1) editor.toggleHeading(2);
    else if (st.headingLevel === 2) editor.toggleHeading(2);
    else editor.toggleHeading(1);
  };

  const items: Item[] = [
    { key: 'h', icon: st.headingLevel === 2 ? 'textformat.size.smaller' : 'textformat.size', onPress: cycleHeading, active: !!st.headingLevel },
    { key: 'b', icon: 'bold', onPress: editor.toggleBold, active: st.isBoldActive },
    { key: 'i', icon: 'italic', onPress: editor.toggleItalic, active: st.isItalicActive },
    { key: 's', icon: 'strikethrough', onPress: editor.toggleStrike, active: st.isStrikeActive },
    { key: 'task', icon: 'checklist', onPress: editor.toggleTaskList, active: st.isTaskListActive },
    { key: 'ul', icon: 'list.bullet', onPress: editor.toggleBulletList, active: st.isBulletListActive },
    { key: 'ol', icon: 'list.number', onPress: editor.toggleOrderedList, active: st.isOrderedListActive },
    { key: 'q', icon: 'text.quote', onPress: editor.toggleBlockquote, active: st.isBlockquoteActive },
    { key: 'img', icon: 'photo', onPress: onImage },
    { key: 'file', icon: 'paperclip', onPress: onFile },
  ];

  return (
    <View style={[s.bar, { borderTopColor: t.border, backgroundColor: t.bg }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={s.items}>
        {items.map((it) => (
          <IconButton key={it.key} name={it.icon} onPress={it.onPress} active={it.active} size={19} />
        ))}
      </ScrollView>
      {onDone && (
        <View style={[s.done, { borderLeftColor: t.border }]}>
          <IconButton name="keyboard.chevron.compact.down" onPress={onDone} size={19} color={t.muted} />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, height: 50 },
  items: { paddingHorizontal: 8, gap: 2, alignItems: 'center' },
  done: { borderLeftWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6 },
});
