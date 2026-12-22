// 話した文を登録画面の欄に分ける処理
import { describe, expect, it } from 'vitest';
import { fixName, joinSpeech, learnPair, matchName, parseVoice, pickSpeech, resolveTime, voiceDate, voiceNumber, voiceTime, type VoiceContext } from '../src/core/voice';

const ctx: VoiceContext = {
  today: '2026-12-22', // 火曜日
  shipping: true,
  departments: [{ id: 'kaju', name: '果樹' }, { id: 'sanrin', name: '山林' }, { id: 'ryokka', name: '緑化' }],
  methods: [
    { id: 'yamato', name: 'ヤマト' }, { id: 'sagawa', name: '佐川' }, { id: 'pickup', name: '引取' },
    { id: 'delivery', name: '配達' }, { id: 'yamato_direct', name: 'ヤマト産直' }, { id: 'sagawa_direct', name: '佐川産直' },
  ],
  staff: [{ id: 'S1', name: '岡宗 俊介' }, { id: 'S2', name: '山田 太郎' }, { id: 'S3', name: '山田 花子' }],
  channels: [{ id: 'phone', name: '電話' }, { id: 'fax', name: 'FAX' }],
};
const p = (s: string, over: Partial<VoiceContext> = {}) => parseVoice(s, { ...ctx, ...over });

describe('話した文を欄に分ける', () => {
  it('ひととおり話した場合', () => {
    const r = p('注文主は佐藤園芸、納品先は武田芳翠園、納品日は12月25日、品名はベニシダ、数量は50本です。');
    expect(r).toMatchObject({ head: '佐藤園芸', shipTo: '武田芳翠園', deliveryDate: '2026-12-25', unread: [] });
    expect(r.items).toEqual([{ itemName: 'ベニシダ', packSize: '', unit: '本', quantity: '50', packageCount: '', spare: '' }]);
  });

  it('句読点がなくても分ける', () => {
    const r = p('注文先は佐藤園芸納品日は明日品名はベニシダ数量は50');
    expect(r).toMatchObject({ head: '佐藤園芸', deliveryDate: '2026-12-23', unread: [] });
    expect(r.items[0]).toMatchObject({ itemName: 'ベニシダ', quantity: '50' });
  });

  it('「は」を省いても、文の切れ目なら分ける', () => {
    const r = p('注文主 山田商店 品名 ミカン 数量 10 備考 急ぎ');
    expect(r).toMatchObject({ head: '山田商店', note: '急ぎ', unread: [] });
    expect(r.items[0]).toMatchObject({ itemName: 'ミカン', quantity: '10' });
  });

  it('品目が2つ以上', () => {
    const r = p('品名はミカン、入り量は5キロ、数量は10箱、梱包数は5、品名はレモン、数量は3箱');
    expect(r.items).toEqual([
      { itemName: 'ミカン', packSize: '5', unit: 'kg', quantity: '10', packageCount: '5', spare: '' },
      { itemName: 'レモン', packSize: '', unit: '箱', quantity: '3', packageCount: '', spare: '' },
    ]);
  });

  it('品名に続けて数を言う', () => {
    expect(p('品名はミカン5キロを10箱').items[0]).toMatchObject({ itemName: 'ミカン', packSize: '5', unit: 'kg', quantity: '10' });
    expect(p('品名はベニシダ 10.5ポット 50本').items[0]).toMatchObject({ itemName: 'ベニシダ 10.5ポット', quantity: '50', unit: '本' });
    expect(p('品名はヒノキ 1万6640本').items[0]).toMatchObject({ itemName: 'ヒノキ', quantity: '16640' });
  });

  it('品名の中の数や大きさを、数量と取り違えない', () => {
    expect(p('品名はみかん2L').items[0]).toMatchObject({ itemName: 'みかん2L', quantity: '' });
    expect(p('品名は千両').items[0]).toMatchObject({ itemName: '千両', quantity: '' });
    expect(p('品名はベニシダ、規格は10.5ポット、数量は50').items[0]).toMatchObject({ itemName: 'ベニシダ 10.5ポット', quantity: '50' });
  });

  it('備考の中の言葉を、項目名と取り違えない', () => {
    const r = p('備考は商品が傷みやすいので時間厳守、数量限定');
    expect(r.note).toBe('商品が傷みやすいので時間厳守、数量限定');
    expect(r.items).toEqual([]);
  });

  it('出荷方法・部門・担当・受付経路', () => {
    const r = p('部門は緑化、出荷方法は大和産直、担当は岡宗さん、受付経路は電話');
    expect(r).toMatchObject({ department: 'ryokka', method: 'yamato_direct', assignees: ['S1'], channel: 'phone', unread: [] });
    expect(p('出荷方法は引き取り').method).toBe('pickup');
    expect(p('出荷方法は佐川急便').method).toBe('sagawa');
  });

  it('決められないものは捨てずに知らせる', () => {
    expect(p('担当は山田').unread[0]).toContain('同じ名字');
    expect(p('えーと、納品日はそのうち、数量はたくさん').unread).toEqual(['「えーと」', '納品日「そのうち」', '数量「たくさん」']);
    expect(p('出荷方法はトラック').unread).toEqual(['出荷方法「トラック」']);
  });

  it('納品日に続けて時間を言う・出荷予定日の未定', () => {
    const r = p('納品日は12月25日の午前中、出荷予定日は未定');
    expect(r.deliveryDate).toBe('2026-12-25');
    expect(r.time?.am).toBe(true);
    expect(r.shipDate).toBe('undecided');
  });

  it('業務タスクでは、ない欄のことを知らせる', () => {
    const r = p('件名は草刈り、予定日は金曜日、数量は3', { shipping: false });
    expect(r).toMatchObject({ head: '草刈り', shipDate: '2026-12-25', items: [], unread: ['数量「3」'] });
  });

  it('何も話していなければ空', () => {
    expect(p('')).toEqual({ items: [], unread: [] });
  });
});

describe('数・日付・時刻', () => {
  it('数', () => {
    for (const [a, b] of [['50', '50'], ['1,200', '1200'], ['10.5', '10.5'], ['1万6640', '16640'], ['三百二十', '320'], ['十', '10'], ['二万', '20000'], ['あ', '']]) {
      expect(voiceNumber(a)).toBe(b);
    }
  });

  it('日付', () => {
    const d = (s: string, past = false) => voiceDate(s, '2026-12-22', past)?.date ?? null;
    expect(d('12/25')).toBe('2026-12-25');
    expect(d('1月8日')).toBe('2027-01-08'); // 年明け
    expect(d('十二月二十五日')).toBe('2026-12-25');
    expect(d('25日')).toBe('2026-12-25');
    expect(d('5日')).toBe('2027-01-05'); // 過ぎた日なら来月
    expect(d('5日', true)).toBe('2026-12-05'); // 受注日は過ぎた日
    expect(d('明後日')).toBe('2026-12-24');
    expect(d('3日後')).toBe('2026-12-25');
    expect(d('金曜日')).toBe('2026-12-25');
    expect(d('月曜')).toBe('2026-12-28');
    expect(d('来週の月曜日')).toBe('2026-12-28');
    expect(d('今月末')).toBe('2026-12-31');
    expect(d('来月末')).toBe('2027-01-31');
    expect(d('2月30日')).toBe(null);
    expect(d('いつか')).toBe(null);
    expect(voiceDate('12月20日', '2027-01-05', true)?.date).toBe('2026-12-20');
  });

  it('時刻は出荷方法に合わせる', () => {
    const t = (s: string, m: string) => resolveTime(voiceTime(s)!, m);
    expect(t('午前中', 'yamato')).toBe('AM');
    expect(t('14時から16時', 'yamato')).toBe('14-16');
    expect(t('午後2時から4時', 'yamato')).toBe('14-16');
    expect(t('2時から4時', 'sagawa')).toBe('14-16');
    expect(t('12時から14時', 'yamato')).toBe(''); // ヤマトにはない時間帯
    expect(t('10時半', 'pickup')).toBe('10:30');
    expect(t('午後3時15分', 'delivery')).toBe('15:15');
    expect(t('10:00', 'pickup')).toBe('10:00');
    expect(t('午前中', 'pickup')).toBe('');
    expect(t('午前中', 'yamato_direct')).toBe('');
  });
});

describe('今までの名前と見比べる', () => {
  const known = ['(株)佐藤園芸', '(有)グリーンファームアンドウ', '高知青果', '高知青果 本店'];
  it('会社の種類を除いて同じなら、登録済みの名前にそろえる', () => {
    expect(matchName('佐藤園芸', known).exact).toBe('(株)佐藤園芸');
    expect(matchName('株式会社佐藤園芸さん', known).exact).toBe('(株)佐藤園芸');
  });
  it('似ている名前は候補として出すだけ', () => {
    expect(matchName('砂糖園芸', known)).toEqual({ exact: '', near: ['(株)佐藤園芸'] });
    expect(matchName('グリーンファーム安藤', known)).toEqual({ exact: '', near: ['(有)グリーンファームアンドウ'] });
  });
  it('似ていなければ何も出さない', () => {
    expect(matchName('森林組合', known)).toEqual({ exact: '', near: [] });
  });
});

describe('聞き違いを直す', () => {
  const known = ['佐藤園芸', '花良治', 'ミカン'];
  const words = [{ heard: 'ケラジ', correct: '花良治' }, { heard: '紅羊歯', correct: 'ベニシダ' }];
  it('前に直した言葉は、次から正しい名前にする', () => {
    expect(fixName('けらじ', known, words)).toEqual({ value: '花良治', near: ['花良治'] });
    expect(fixName('紅羊歯 10.5ポット', known, words).value).toBe('ベニシダ 10.5ポット');
    expect(fixName('みかん', known, words)).toEqual({ value: 'ミカン', near: [] });
    expect(fixName('砂糖園芸', known, words)).toEqual({ value: '砂糖園芸', near: ['佐藤園芸'] });
  });
  it('登録済みの名前は、覚えた言葉より優先する', () => {
    expect(fixName('佐藤園芸', known, [{ heard: '佐藤園芸', correct: '花良治' }]).value).toBe('佐藤園芸');
  });
  it('覚える組は、直したものだけ', () => {
    expect(learnPair('けらじ', '花良治')).toEqual({ heard: 'けらじ', correct: '花良治' });
    expect(learnPair('紅羊歯 10.5ポット', 'ベニシダ 10.5ポット')).toEqual({ heard: '紅羊歯', correct: 'ベニシダ' });
    expect(learnPair('みかん', 'ミカン')).toBe(null);
    expect(learnPair('けらじ', '')).toBe(null);
  });
  it('重なって届いた聞き取り結果をつなぐ', () => {
    expect(joinSpeech(['注文主は', '注文主は佐藤園芸', '品名はミカン'])).toBe('注文主は佐藤園芸、品名はミカン');
  });
  it('知っている名前が入った候補を選ぶ', () => {
    expect(pickSpeech(['注文主は砂糖園芸', '注文主は佐藤園芸'], known)).toBe('注文主は佐藤園芸');
    expect(pickSpeech(['あ', 'い'], known)).toBe('あ');
  });
});
