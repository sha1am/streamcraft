import { useId } from 'react'
import { Check, WandSparkles } from 'lucide-react'
import { schemes, themeNames, type ThumbnailTheme } from './composition'

export function ThemePicker({ value, onChange, disabled, episode }: {
  value: ThumbnailTheme
  onChange: (value: ThumbnailTheme) => void
  disabled?: boolean
  episode?: boolean
}) {
  const group = useId()
  return <fieldset className="theme-picker" disabled={disabled}>
    <legend className="field-label">{episode ? 'Video theme' : 'Thumbnail theme'}</legend>
    <div className="theme-options">
      {(['auto', ...themeNames] as const).map((choice, index) => {
        const [base, glow, accent] = schemes[index - 1] ?? []
        const name = choice === 'auto' && episode ? 'Playlist' : choice[0].toUpperCase() + choice.slice(1)
        return <label key={choice}>
          <input type="radio" name={group} value={choice} checked={value === choice}
            onChange={() => onChange(choice)} />
          <span className="theme-sample" style={index ? {
            background: 'radial-gradient(circle at 78% 42%, ' + glow + ', ' + base + ')', color: accent,
          } : undefined} aria-hidden="true">
            {index ? <><b>01</b><i/></> : <WandSparkles size={16}/>}
            {value === choice && <Check size={12} strokeWidth={3}/>}
          </span>
          {name}
        </label>
      })}
    </div>
  </fieldset>
}
