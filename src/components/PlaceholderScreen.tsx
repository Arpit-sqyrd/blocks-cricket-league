import styles from './PlaceholderScreen.module.css'

// Stand-in for screens not built yet. Each route replaces it in the task named here.
export function PlaceholderScreen({ title, task }: { title: string; task: number }) {
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.note}>Coming in Task {task}.</p>
    </section>
  )
}
